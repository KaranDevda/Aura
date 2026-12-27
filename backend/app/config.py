"""Settings come from the environment (or backend/.env). Secrets never leave this process."""
import shutil
import sys
from functools import lru_cache
from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict

BACKEND_DIR = Path(__file__).resolve().parent.parent


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=BACKEND_DIR / ".env", extra="ignore")

    # Moss Inference (the reasoning engine)
    moss_project_id: str = ""
    moss_project_key: str = ""
    moss_base_url: str = "https://inference.moss.dev/v1"
    moss_model: str = "moss/fastlane-1"
    moss_connect_timeout_s: float = 5.0
    moss_read_timeout_s: float = 15.0

    # Speech to text: auto | deepgram | sarvam | browser
    stt_provider: str = "auto"
    deepgram_api_key: str = ""
    deepgram_model: str = "nova-3"
    sarvam_api_key: str = ""
    sarvam_stt_model: str = "saaras:v4"
    # translit = Latin-script output, which is how Hinglish is normally read
    sarvam_stt_mode: str = "translit"

    # Text to speech: auto | sarvam | cartesia | elevenlabs | macos | browser
    tts_provider: str = "auto"
    sarvam_tts_model: str = "bulbul:v3"
    cartesia_api_key: str = ""
    cartesia_model: str = "sonic-3.6"
    elevenlabs_api_key: str = ""
    elevenlabs_model: str = "eleven_flash_v2_5"

    # Application
    database_url: str = f"sqlite:///{BACKEND_DIR / 'aura.db'}"
    data_dir: Path = BACKEND_DIR / "data"
    cors_origins: str = "http://localhost:5173,http://127.0.0.1:5173"
    # When set, every API call and voice socket must present it. Set this on any public deployment.
    app_access_token: str = ""
    timezone: str = "Asia/Kolkata"
    max_upload_mb: int = 8
    max_recording_mb: int = 40
    max_turns_per_minute: int = 30
    requests_per_minute: int = 600
    costly_requests_per_minute: int = 30
    max_session_minutes: int = 20
    # Silence that ends a customer's turn: after a finished sentence, one that may go on, and one that sounds unfinished
    turn_silence_ms: int = 500
    turn_silence_unsure_ms: int = 850
    turn_silence_unfinished_ms: int = 1400
    transcript_retention_days: int = 30

    @property
    def moss_configured(self) -> bool:
        return bool(self.moss_project_id and self.moss_project_key)

    @property
    def origins(self) -> list[str]:
        return [o.strip().rstrip("/") for o in self.cors_origins.split(",") if o.strip()]

    @property
    def active_stt(self) -> str:
        """The server-side STT provider in use, or 'browser' when none has a key."""
        keys = {"deepgram": self.deepgram_api_key, "sarvam": self.sarvam_api_key}
        if self.stt_provider in keys:
            return self.stt_provider if keys[self.stt_provider] else "browser"
        if self.stt_provider == "browser":
            return "browser"
        # Sarvam first: it is built for Hindi-English code-mixing.
        return next((p for p in ("sarvam", "deepgram") if keys[p]), "browser")

    @property
    def active_tts(self) -> str:
        keys = {"sarvam": self.sarvam_api_key, "cartesia": self.cartesia_api_key, "elevenlabs": self.elevenlabs_api_key}
        if self.tts_provider in keys:
            return self.tts_provider if keys[self.tts_provider] else "browser"
        if self.tts_provider == "browser":
            return "browser"
        paid = "" if self.tts_provider == "macos" else next((p for p in ("sarvam", "cartesia", "elevenlabs") if keys[p]), "")
        return paid or self.local_tts

    @property
    def local_tts(self) -> str:
        """Without a voice provider, macOS can render its own voice here. Unlike the browser's voice, the page then plays
        the audio itself, so echo cancellation knows it and the agent does not hear itself."""
        return "macos" if sys.platform == "darwin" and shutil.which("say") else "browser"


def reload_settings() -> Settings:
    """Read backend/.env again, so a key added while the server runs works without a restart."""
    get_settings.cache_clear()
    return get_settings()


@lru_cache
def get_settings() -> Settings:
    return Settings()
