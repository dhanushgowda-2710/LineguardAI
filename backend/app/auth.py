"""Role-based authentication, demo accounts, and authorization guards."""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import time
from dataclasses import dataclass

from fastapi import Depends, Header, HTTPException

from app.config import settings
from app.schemas import Case, CaseWorkflowStatus, DemoAccountHint, UserAccount, UserRole

FORWARDED_VISIBLE_STATUSES = {
    CaseWorkflowStatus.FORWARDED_TO_OFFICER,
    CaseWorkflowStatus.OFFICER_INFO_REQUESTED,
    CaseWorkflowStatus.OFFICER_REVIEW_RECORDED,
}

BANK_VISIBLE_STATUSES = {
    CaseWorkflowStatus.SUBMITTED,
    CaseWorkflowStatus.BANK_REVIEW,
    CaseWorkflowStatus.DOC_REQUESTED,
    CaseWorkflowStatus.FORWARDED_TO_OFFICER,
    CaseWorkflowStatus.OFFICER_INFO_REQUESTED,
    CaseWorkflowStatus.OFFICER_REVIEW_RECORDED,
    CaseWorkflowStatus.BANK_REVIEW_COMPLETED,
}


@dataclass(frozen=True)
class _DemoCredential:
    account: UserAccount
    password: str
    scope_label: str


DEMO_ACCOUNTS: list[_DemoCredential] = [
    _DemoCredential(
        account=UserAccount(
            id="user-merchant-1",
            email="merchant@ravi.example",
            display_name="Ravi (Account Holder)",
            role=UserRole.MERCHANT,
            bank_name="State Bank of India (SBI)",
        ),
        password="merchant123",
        scope_label="Account Holder · Primary Merchant Account",
    ),
    _DemoCredential(
        account=UserAccount(
            id="user-merchant-2",
            email="merchant2@kiran.example",
            display_name="Kiran (Account Holder)",
            role=UserRole.MERCHANT,
            bank_name="Sample Cooperative Bank",
        ),
        password="merchant123",
        scope_label="Account Holder · Secondary Account",
    ),
    _DemoCredential(
        account=UserAccount(
            id="user-bank-1",
            email="reviewer@demonational.example",
            display_name="Priya Rao (Bank Nodal Reviewer)",
            role=UserRole.BANK_REVIEWER,
            bank_name="Nodal Bank Desk (All Scheduled Banks)",
        ),
        password="bank123",
        scope_label="Bank Reviewer · Nodal Review Desk",
    ),
    _DemoCredential(
        account=UserAccount(
            id="user-bank-2",
            email="reviewer@samplecoop.example",
            display_name="Arvind Nair (Bank Nodal Reviewer)",
            role=UserRole.BANK_REVIEWER,
            bank_name="Sample Cooperative Bank",
        ),
        password="bank123",
        scope_label="Bank Reviewer · Cooperative Bank Branch",
    ),
    _DemoCredential(
        account=UserAccount(
            id="user-officer-1",
            email="officer@cybercell.example",
            display_name="Inspector Meenakshi (Investigating Officer)",
            role=UserRole.INVESTIGATING_OFFICER,
            department="Cyber Crime Investigation Cell",
        ),
        password="officer123",
        scope_label="Investigating Officer · Cyber Crime Investigation Cell",
    ),
]

_BY_EMAIL = {item.account.email.lower(): item for item in DEMO_ACCOUNTS}
_BY_ID = {item.account.id: item.account for item in DEMO_ACCOUNTS}


def list_demo_account_hints() -> list[DemoAccountHint]:
    """Return demo credentials for all three roles."""
    return [
        DemoAccountHint(
            email=item.account.email,
            password=item.password,
            display_name=item.account.display_name,
            role=item.account.role,
            scope_label=item.scope_label,
        )
        for item in DEMO_ACCOUNTS
    ]


def authenticate_user(email: str, password: str) -> UserAccount | None:
    """Validate demo email and password using constant-time comparison."""
    rec = _BY_EMAIL.get(email.strip().lower())
    if rec is None:
        return None
    if not hmac.compare_digest(rec.password, password):
        return None
    return rec.account


def issue_token(user: UserAccount, ttl_seconds: int = 86400) -> str:
    """Sign an HMAC-SHA256 bearer token for the authenticated user."""
    payload = json.dumps(
        {"sub": user.id, "role": user.role.value, "exp": int(time.time()) + ttl_seconds},
        separators=(",", ":"),
    ).encode("utf-8")
    b64_payload = base64.urlsafe_b64encode(payload).decode("ascii")
    sig = hmac.new(
        settings.auth_secret.encode("utf-8"),
        b64_payload.encode("ascii"),
        hashlib.sha256,
    ).hexdigest()
    return f"{b64_payload}.{sig}"


def verify_token(token: str) -> UserAccount | None:
    """Verify an HMAC-SHA256 bearer token and return the UserAccount if valid."""
    parts = token.split(".", 1)
    if len(parts) != 2:
        return None
    b64_payload, sig = parts
    expected_sig = hmac.new(
        settings.auth_secret.encode("utf-8"),
        b64_payload.encode("ascii"),
        hashlib.sha256,
    ).hexdigest()
    if not hmac.compare_digest(sig, expected_sig):
        return None
    try:
        raw = base64.urlsafe_b64decode(b64_payload.encode("ascii"))
        data = json.loads(raw)
        if int(data.get("exp", 0)) < int(time.time()):
            return None
        return _BY_ID.get(str(data.get("sub", "")))
    except Exception:
        return None


def get_optional_user(
    authorization: str | None = Header(default=None),
) -> UserAccount | None:
    """Parse Authorization: Bearer <token> when provided; raises 401 if malformed/expired."""
    if not authorization:
        return None
    scheme, _, token = authorization.partition(" ")
    if scheme.lower() != "bearer" or not token:
        raise HTTPException(status_code=401, detail="Invalid authorization header")
    user = verify_token(token.strip())
    if user is None:
        raise HTTPException(status_code=401, detail="Invalid or expired session token")
    return user


def require_user(
    user: UserAccount | None = Depends(get_optional_user),
) -> UserAccount:
    """Require an authenticated user session."""
    if user is None:
        raise HTTPException(status_code=401, detail="Authentication required")
    return user


def _norm_bank(name: str) -> str:
    s = name.strip().lower()
    if s.endswith("(simulated)"):
        s = s[: -len("(simulated)")].strip()
    return s


def _bank_matches(case: Case, user: UserAccount) -> bool:
    case_bank = case.assigned_bank or (case.notice.bank if case.notice else None)
    if not case_bank:
        return user.id == "user-bank-1"
    norm_case = _norm_bank(case_bank)
    if user.id == "user-bank-1":
        # Primary nodal bank reviewer handles all major Indian banks and Demo National cases,
        # while keeping secondary Cooperative Bank cases isolated to user-bank-2 for RBAC checks.
        return norm_case != "sample cooperative bank"
    if not user.bank_name:
        return False
    return norm_case == _norm_bank(user.bank_name)


def _department_matches(case: Case, user: UserAccount) -> bool:
    if not user.department:
        return False
    if user.id == "user-officer-1" or not case.forwarded_department:
        return True
    return case.forwarded_department.strip().lower() == user.department.strip().lower()


def can_view_case(user: UserAccount, case: Case) -> bool:
    """Return True if the authenticated role is authorized to view this Case."""
    if user.role == UserRole.MERCHANT:
        return case.owner_user_id == user.id
    if user.role == UserRole.BANK_REVIEWER:
        return case.status in BANK_VISIBLE_STATUSES and _bank_matches(case, user)
    if user.role == UserRole.INVESTIGATING_OFFICER:
        return case.status in FORWARDED_VISIBLE_STATUSES and _department_matches(case, user)
    return False


def assert_can_view_case(user: UserAccount | None, case: Case) -> None:
    """Enforce case visibility when an authenticated user is present."""
    if user is None:
        return
    if not can_view_case(user, case):
        raise HTTPException(
            status_code=403,
            detail="You are not authorized to access this case.",
        )


def assert_merchant_owner(user: UserAccount | None, case: Case) -> None:
    """Enforce merchant ownership for merchant mutations."""
    if user is None:
        return
    if user.role != UserRole.MERCHANT or case.owner_user_id != user.id:
        raise HTTPException(
            status_code=403,
            detail="Only the owning merchant can perform this action.",
        )
