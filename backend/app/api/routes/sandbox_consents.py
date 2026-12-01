"""Email consent for the hosted synthetic workspace; no staff acceptance."""
import base64
import hashlib
import json
import os
import secrets
from email.message import EmailMessage
from email.utils import formataddr
from typing import Annotated, Literal
from urllib.error import HTTPError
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

router = APIRouter(prefix="/api/v1", tags=["Email consent"])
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
    confirmed: StrictBool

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

def gmail_access_token(client_id: str, secret: str, refresh: str) -> str:
    req = HttpRequest(
        "https://oauth2.googleapis.com/token",
        data=urlencode({
            "client_id": client_id,
            "client_secret": secret,
            "refresh_token": refresh,
            "grant_type": "refresh_token",
        }).encode(),
        headers={"Content-Type": "application/x-www-form-urlencoded"},
        method="POST",
    )
    try:
        with urlopen(req, timeout=10) as response:
            payload = json.loads(response.read(32768))
        access = payload["access_token"]
        if not isinstance(access, str) or not access:
            raise ValueError("Missing access token")
        return access
    except HTTPError as exc:
        if exc.code in (400, 401, 403):
            raise DomainError(
                503, "GMAIL_AUTH_REQUIRED",
                "La cuenta remitente de Gmail necesita una nueva autorización.",
            ) from None
        raise DomainError(502, "EMAIL_SEND_FAILED", "Gmail no está disponible.") from None
    except Exception:
        raise DomainError(502, "EMAIL_SEND_FAILED", "No se pudo conectar con Gmail.") from None


def send_email(email: str, token: str) -> str:
    client_id = os.environ.get("GMAIL_CLIENT_ID", "").strip()
    secret = os.environ.get("GMAIL_CLIENT_SECRET", "").strip()
    refresh = os.environ.get("GMAIL_REFRESH_TOKEN", "").strip()
    sender = os.environ.get("GMAIL_SENDER", "").strip()
    if not all((client_id, secret, refresh, sender)):
        raise DomainError(
            503, "EMAIL_NOT_CONFIGURED",
            "El administrador debe autorizar la cuenta remitente de Gmail.",
        )
    # Send only a generic invitation. No patient identity or health data.
    link = "https://bodyvision-ai-redesign.onrender.com/#/autorizar/" + token
    message = EmailMessage()
    message["From"] = formataddr(("BodyVision", sender))
    message["To"] = email
    message["Subject"] = "BodyVision | Solicitud de autorización"
    message.set_content(
        "BodyVision: tienes una solicitud de autorización pendiente.\n\n"
        "Abre este enlace para leer las condiciones y aceptar o rechazar:\n"
        + link
        + "\n\nEl enlace vence en 24 horas. Si no esperabas este correo, ignóralo."
    )
    raw = base64.urlsafe_b64encode(message.as_bytes()).decode("ascii")
    access = gmail_access_token(client_id, secret, refresh)
    req = HttpRequest(
        "https://gmail.googleapis.com/gmail/v1/users/me/messages/send",
        data=json.dumps({"raw": raw}).encode(),
        headers={"Authorization": "Bearer " + access, "Content-Type": "application/json"},
        method="POST",
    )
    try:
        with urlopen(req, timeout=10) as response:
            result = json.loads(response.read(32768))
        identifier = result.get("id")
        if not isinstance(identifier, str) or not identifier or len(identifier) > 256:
            raise ValueError("Invalid Gmail message ID")
        return identifier
    except HTTPError as exc:
        if exc.code in (401, 403):
            raise DomainError(
                503, "GMAIL_AUTH_REQUIRED",
                "Revisa la autorización y el permiso de envío de Gmail.",
            ) from None
        if exc.code == 429:
            raise DomainError(429, "EMAIL_RATE_LIMIT", "Gmail alcanzó su límite de envío.") from None
        raise DomainError(502, "EMAIL_SEND_FAILED", "Gmail no aceptó el correo.") from None
    except Exception:
        raise DomainError(502, "EMAIL_SEND_FAILED", "No se pudo enviar el correo.") from None


@router.get("/sandbox/consents")
def list_consents(scope: Scope):
    rows = scope.connection.execute(text("""
        SELECT c.id,c.profile_id,COALESCE(p.display_name,p.display_code) AS patient_name,
          c.created_at,c.responded_at AS accepted_at,c.expires_at,
          left(c.email,1)||'•••@'||split_part(c.email,'@',2) AS email_mask,
          CASE WHEN c.status='revoked' THEN 'revoked'
            WHEN c.status='rejected' THEN 'rejected'
            WHEN c.status='pending' AND c.link_expires_at<=now() THEN 'expired'
            WHEN c.status='pending' THEN 'pending'
            WHEN c.expires_at<=now() THEN 'expired'
            WHEN c.expires_at<=now()+interval '30 days' THEN 'expiring'
            ELSE 'active' END AS state
        FROM sandbox_email_consents c JOIN profiles p
          ON p.id=c.profile_id AND p.organization_id=c.organization_id
        WHERE c.organization_id=:org ORDER BY c.created_at DESC,c.id
    """), {"org":scope.organization_id}).mappings().all()
    return {"items":[dict(r) for r in rows]}

@router.post("/sandbox/consents",status_code=201)
def create_consent(data: Create, scope: Scope, request: Request):
    writer(request)
    if not data.confirmed:
        raise DomainError(422, "CONFIRMATION_REQUIRED", "Confirma el permiso de contacto.")
    row = records.profile(scope,data.profile_id,write=True)
    email = row.get("email")
    if not email:
        raise DomainError(422,"EMAIL_REQUIRED","Registra primero el correo electrónico del paciente.")
    conn = scope.connection
    params = {"org":scope.organization_id,"profile":data.profile_id,"actor":scope.actor_id}
    conn.execute(text("SELECT pg_advisory_xact_lock(hashtextextended(:org,1))"),{"org":str(scope.organization_id)})
    if conn.execute(text("SELECT sandbox_email_ready(:org,:profile)"),params).scalar_one():
        raise DomainError(409,"CONSENT_CONFLICT","El expediente ya tiene una autorización vigente.")
    counts = conn.execute(text("""
      SELECT count(*) AS total,count(*) FILTER (WHERE profile_id=:profile) AS patient,
        count(*) FILTER (WHERE profile_id=:profile AND created_at>now()-interval '2 minutes') AS recent
      FROM sandbox_email_consents WHERE organization_id=:org AND created_at>now()-interval '24 hours'
    """),params).mappings().one()
    if counts["total"]>=20 or counts["patient"]>=5 or counts["recent"]:
        raise DomainError(429,"EMAIL_RATE_LIMIT","Límite de solicitudes alcanzado. Intenta más tarde.")
    token=secrets.token_urlsafe(32)
    sid=send_email(email,token)
    old=conn.execute(text("SELECT id FROM sandbox_email_consents WHERE organization_id=:org AND profile_id=:profile AND status='pending'"),params).scalars().all()
    for identifier in old:
        conn.execute(text("SELECT sandbox_email_revoke(:id)"),{"id":identifier})
    identifier=uuid4()
    conn.execute(text("""
      INSERT INTO sandbox_email_consents(id,organization_id,profile_id,created_by,email,digest,provider_sid)
      VALUES(:id,:org,:profile,:actor,:email,:digest,:sid)
    """),{**params,"id":identifier,"email":email,"digest":hashlib.sha256(token.encode()).hexdigest(),"sid":sid})
    return {"id":identifier,"status":"submitted"}

@router.patch("/sandbox/consents/{consent_id}")
def change_consent(consent_id: UUID,data: Change,scope: Scope,request: Request):
    writer(request)
    if not data.confirmed:
        raise DomainError(422,"CONFIRMATION_REQUIRED","Confirma la cancelación o revocación.")
    if not scope.connection.execute(text("SELECT sandbox_email_revoke(:id)"),{"id":consent_id}).scalar_one():
        raise DomainError(409,"CONSENT_CONFLICT","La solicitud ya no está disponible.")
    return {"id":consent_id}

@router.post("/sandbox/consents/public")
def public_consent(data: PublicAction,request: Request):
    digest=hashlib.sha256(data.token.encode()).hexdigest()
    with request.app.state.engine.begin() as conn:
        state=conn.execute(text("SELECT sandbox_email_public(:digest,:action)"),{"digest":digest,"action":data.action}).scalar_one()
    if state=="unavailable":
        raise DomainError(410,"CONSENT_LINK_EXPIRED","El enlace venció, se utilizó o fue cancelado.")
    return {"state":state,"notice":NOTICE if state=="pending" else None}
