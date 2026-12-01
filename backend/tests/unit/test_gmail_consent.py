import base64
import json
from email import policy
from email.parser import BytesParser
from unittest.mock import MagicMock, patch

import pytest

from app.api.routes.sandbox_consents import send_email
from app.core.errors import DomainError


def response(data):
    result = MagicMock()
    result.__enter__.return_value.read.return_value = json.dumps(data).encode()
    return result


def test_gmail_sends_only_invitation_to_external_recipient():
    env = {
        "GMAIL_CLIENT_ID": "fake-client",
        "GMAIL_CLIENT_SECRET": "fake-secret",
        "GMAIL_REFRESH_TOKEN": "fake-refresh",
        "GMAIL_SENDER": "sender@example.com",
    }
    with (
        patch.dict("os.environ", env, clear=True),
        patch(
            "app.api.routes.sandbox_consents.urlopen",
            side_effect=[response({"access_token": "fake-access"}), response({"id": "gmail-id"})],
        ) as call,
    ):
        assert send_email("recipient@example.net", "token") == "gmail-id"
    refresh, send = [item.args[0] for item in call.call_args_list]
    assert refresh.full_url == "https://oauth2.googleapis.com/token"
    assert send.full_url == "https://gmail.googleapis.com/gmail/v1/users/me/messages/send"
    assert send.get_header("Authorization") == "Bearer fake-access"
    raw = json.loads(send.data)["raw"]
    message = BytesParser(policy=policy.default).parsebytes(base64.urlsafe_b64decode(raw))
    assert message["To"] == "recipient@example.net"
    assert "#/autorizar/token" in message.get_content()


def test_gmail_unconfigured_fails_without_sending():
    with (
        patch.dict("os.environ", {}, clear=True),
        patch("app.api.routes.sandbox_consents.urlopen") as call,
        pytest.raises(DomainError) as error,
    ):
        send_email("recipient@example.net", "token")
    assert error.value.status == 503
    call.assert_not_called()
