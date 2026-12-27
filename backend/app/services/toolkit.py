"""Shared by every business tool: argument validation, refusals and the business clock."""
import re
from datetime import date, datetime, timedelta
from zoneinfo import ZoneInfo

from pydantic import BaseModel, ConfigDict, field_validator

from ..config import get_settings

HORIZON_DAYS = 30


def now() -> datetime:
    return datetime.now(ZoneInfo(get_settings().timezone))


class Args(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    @field_validator("date", check_fields=False)
    @classmethod
    def _date(cls, v):
        d = date.fromisoformat(v)
        today = now().date()
        if d < today:
            raise ValueError("date is in the past")
        if d > today + timedelta(HORIZON_DAYS):
            raise ValueError(f"bookings open only {HORIZON_DAYS} days ahead")
        return d.isoformat()

    @field_validator("time", check_fields=False)
    @classmethod
    def _time(cls, v):
        return datetime.strptime(v, "%H:%M").strftime("%H:%M")

    @field_validator("customer_phone", check_fields=False)
    @classmethod
    def _phone(cls, v):
        digits = re.sub(r"\D", "", v or "")
        if v and not 10 <= len(digits) <= 13:
            raise ValueError("phone number must have 10 digits")
        return digits[-10:]


def fail(code: str, message: str, **extra) -> dict:
    return {"ok": False, "code": code, "message": message, **extra}
