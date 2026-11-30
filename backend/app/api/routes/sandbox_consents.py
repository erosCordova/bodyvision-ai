"""Phone consent for the hosted synthetic workspace; no staff acceptance."""
import base64
import hashlib
import json
import os
import re
import secrets
from typing import Annotated, Literal
from urllib.parse import urlencode
from urllib.request import Request as HttpRequest, urlopen
from uuid import UUID, uuid4

from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel, ConfigDict, Field, StrictBool
from sqlalchemy import text

from app.api.deps import workspace
from app.core.errors import DomainError
from app.models.context import Workspace
from app.repositories import records

router = APIRouter(prefix="/api/v1", tags=["Phone consent"])
Scope = Annotated[Workspace, Depends(workspace, scope="function")]

NOTICE = (
    "Autorizo el tratamiento de los datos de este expediente para registrar mediciones, "
    "fotografías y capturas, generar visualizaciones corporales 3D, análisis y reportes "
    "en BodyVision durante 365 días. No autorizo compartir datos con terceros. "
    "Puedo retirar la autorización solicitándolo al responsable de mi expediente. "
    "Este servicio solo admite datos sintéticos; no es una firma legal."
)

class Create(BaseModel):
    model_config = ConfigDict(extra="forbid")
    profile_id: UUID

class Change(BaseModel):
    model_config = ConfigDict(extra="forbid")
    action: Literal["revoke"]
    confirmed: StrictBool

class PublicAction(BaseModel):
    model_config = ConfigDict(extra="forbid")
    token: str = Field(pattern=r"^[A-Za-z0-9_-]{43}$")
    action: Literal["inspect", "accepted", "rejected"]

def writer(request):
    if request.state.sandbox_role not in ("administrator", "specialist"):
        raise DomainError(403, "FORBIDDEN", "No tienes permiso para gestionar solicitudes.")

def send_sms(phone: str, token: str) -> str:
    account = os.environ.get("TWILIO_ACCOUNT_SID", "")
    secret = os.environ.get("TWILIO_AUTH_TOKEN", "")
    sender = os.environ.get("TWILIO_FROM", "")
    allowed = {v.strip() for v in os.environ.get("CONSENT_TEST_PHONES", "").split(",") if v.strip()}
    if not re.fullmatch(r"AC[0-9a-fA-F]{32}", account) or not secret or not sender:
        raise DomainError(503, "SMS_NOT_CONFIGURED", "El servicio SMS aún no está configurado.")
    if phone not in allowed:
        raise DomainError(403, "SMS_RECIPIENT_NOT_VERIFIED", "Número no autorizado para pruebas SMS.")
    link = "https://bodyvision-ai-redesign.onrender.com/#/autorizar/" + token
    body = "BodyVision: revisa y decide sobre una solicitud de autorizacion: " + link
    credentials = base64.b64encode((account + ":" + secret).encode()).decode()
    req = HttpRequest(
        "https://api.twilio.com/2010-04-01/Accounts/" + account + "/Messages.json",
        data=urlencode({"To": phone, "From": sender, "Body": body}).encode(),
        headers={"Authorization": "Basic " + credentials, "Content-Type": "application/x-www-form-urlencoded"},
        method="POST",
    )
    try:
        with urlopen(req, timeout=10) as response:
            result = json.loads(response.read(32768))
        if not re.fullmatch(r"SM[0-9a-fA-F]{32}", result.get("sid", "")):
            raise ValueError("invalid response")
        if result.get("status") not in {"queued", "accepted", "sending", "sent", "delivered"}:
            raise ValueError("rejected SMS")
        return result["sid"]
    except Exception:
        raise DomainError(502, "SMS_SEND_FAILED", "No se pudo enviar el SMS. Revisa el servicio.") from None

@router.get("/sandbox/consents")
def list_consents(scope: Scope):
    rows = scope.connection.execute(text("""
        SELECT c.id,c.profile_id,COALESCE(p.display_name,p.display_code) AS patient_name,
          c.created_at,c.responded_at AS accepted_at,c.expires_at,
          '••••'||right(c.phone,4) AS phone_mask,
          CASE WHEN c.status='revoked' THEN 'revoked'
            WHEN c.status='rejected' THEN 'rejected'
            WHEN c.status='pending' AND c.link_expires_at<=now() THEN 'expired'
            WHEN c.status='pending' THEN 'pending'
            WHEN c.expires_at<=now() THEN 'expired'
            WHEN c.expires_at<=now()+interval '30 days' THEN 'expiring'
            ELSE 'active' END AS state
        FROM sandbox_phone_consents c JOIN profiles p
          ON p.id=c.profile_id AND p.organization_id=c.organization_id
        WHERE c.organization_id=:org ORDER BY c.created_at DESC,c.id
    """), {"org":scope.organization_id}).mappings().all()
    return {"items":[dict(r) for r in rows]}

@router.post("/sandbox/consents",status_code=201)
def create_consent(data: Create, scope: Scope, request: Request):
    writer(request)
    row = records.profile(scope,data.profile_id,write=True)
    phone = row.get("phone")
    if not phone:
        raise DomainError(422,"PHONE_REQUIRED","Registra primero el teléfono del paciente.")
    conn = scope.connection
    params = {"org":scope.organization_id,"profile":data.profile_id,"actor":scope.actor_id}
    conn.execute(text("SELECT pg_advisory_xact_lock(hashtextextended(:org,1))"),{"org":str(scope.organization_id)})
    if conn.execute(text("SELECT sandbox_phone_ready(:org,:profile)"),params).scalar_one():
        raise DomainError(409,"CONSENT_CONFLICT","El expediente ya tiene una autorización vigente.")
    counts = conn.execute(text("""
      SELECT count(*) AS total,count(*) FILTER (WHERE profile_id=:profile) AS patient,
        count(*) FILTER (WHERE profile_id=:profile AND created_at>now()-interval '2 minutes') AS recent
      FROM sandbox_phone_consents WHERE organization_id=:org AND created_at>now()-interval '24 hours'
    """),params).mappings().one()
    if counts["total"]>=20 or counts["patient"]>=5 or counts["recent"]:
        raise DomainError(429,"SMS_RATE_LIMIT","Límite de solicitudes alcanzado. Intenta más tarde.")
    token=secrets.token_urlsafe(32)
    sid=send_sms(phone,token)
    old=conn.execute(text("SELECT id FROM sandbox_phone_consents WHERE organization_id=:org AND profile_id=:profile AND status='pending'"),params).scalars().all()
    for identifier in old:
        conn.execute(text("SELECT sandbox_phone_revoke(:id)"),{"id":identifier})
    identifier=uuid4()
    conn.execute(text("""
      INSERT INTO sandbox_phone_consents(id,organization_id,profile_id,created_by,phone,digest,provider_sid)
      VALUES(:id,:org,:profile,:actor,:phone,:digest,:sid)
    """),{**params,"id":identifier,"phone":phone,"digest":hashlib.sha256(token.encode()).hexdigest(),"sid":sid})
    return {"id":identifier,"status":"submitted"}

@router.patch("/sandbox/consents/{consent_id}")
def change_consent(consent_id: UUID,data: Change,scope: Scope,request: Request):
    writer(request)
    if not data.confirmed:
        raise DomainError(422,"CONFIRMATION_REQUIRED","Confirma la cancelación o revocación.")
    if not scope.connection.execute(text("SELECT sandbox_phone_revoke(:id)"),{"id":consent_id}).scalar_one():
        raise DomainError(409,"CONSENT_CONFLICT","La solicitud ya no está disponible.")
    return {"id":consent_id}

@router.post("/sandbox/consents/public")
def public_consent(data: PublicAction,request: Request):
    digest=hashlib.sha256(data.token.encode()).hexdigest()
    with request.app.state.engine.begin() as conn:
        state=conn.execute(text("SELECT sandbox_phone_public(:digest,:action)"),{"digest":digest,"action":data.action}).scalar_one()
    if state=="unavailable":
        raise DomainError(410,"CONSENT_LINK_EXPIRED","El enlace venció, se utilizó o fue cancelado.")
    return {"state":state,"notice":NOTICE if state=="pending" else None}
