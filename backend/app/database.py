import logging

from sqlalchemy import create_engine, event, inspect
from sqlalchemy.schema import CreateColumn
from sqlalchemy.orm import DeclarativeBase, sessionmaker

from .config import get_settings

log = logging.getLogger("aura.database")


class Base(DeclarativeBase):
    pass


SessionLocal = sessionmaker(expire_on_commit=False)
engine = None


def init_engine(url: str | None = None):
    """Create the engine. SQLite by default; any SQLAlchemy URL (e.g. PostgreSQL) works."""
    global engine
    url = url or get_settings().database_url
    is_sqlite = url.startswith("sqlite")
    engine = create_engine(url, connect_args={"check_same_thread": False, "timeout": 10} if is_sqlite else {})
    if is_sqlite:

        @event.listens_for(engine, "connect")
        def _pragmas(conn, _):
            conn.execute("PRAGMA journal_mode=WAL")
            conn.execute("PRAGMA foreign_keys=ON")

    SessionLocal.configure(bind=engine)
    from . import models  # noqa: F401  (registers tables)

    Base.metadata.create_all(engine)
    _add_missing_columns()
    return engine


def _add_missing_columns():
    """Upgrade an older database in place. Only ever adds columns, with the model's own default value."""
    have = inspect(engine)
    with engine.begin() as conn:
        for table in Base.metadata.sorted_tables:
            present = {c["name"] for c in have.get_columns(table.name)}
            for col in table.columns:
                if col.name in present:
                    continue
                name = f'{table.name}.{col.name}'
                spec = str(CreateColumn(col).compile(dialect=engine.dialect)).replace(" NOT NULL", "")
                conn.exec_driver_sql(f"ALTER TABLE {table.name} ADD COLUMN {spec}")
                if col.default is not None and col.default.is_scalar:
                    conn.execute(table.update().values({col.name: col.default.arg}))
                log.info("added column %s", name)


def get_db():
    with SessionLocal() as db:
        yield db
