"""Application settings loaded from environment variables and .env files."""

from pathlib import Path
from typing import Literal

from pydantic_settings import BaseSettings, SettingsConfigDict

_ROOT_ENV = Path(__file__).resolve().parents[2] / ".env"
_LOCAL_ENV = Path(__file__).resolve().parents[1] / ".env"


class Settings(BaseSettings):
    """Runtime configuration for LienGuard v2."""

    gemini_api_key: str = ""
    gemini_model: str = ""
    lienguard_ai_mode: Literal["mock", "live"] = "mock"
    database_path: str = ""
    auth_secret: str = "lienguard-local-dev-secret-change-in-prod"

    model_config = SettingsConfigDict(
        env_file=(str(_ROOT_ENV), str(_LOCAL_ENV), ".env"),
        env_file_encoding="utf-8",
        extra="ignore",
    )


settings = Settings()
