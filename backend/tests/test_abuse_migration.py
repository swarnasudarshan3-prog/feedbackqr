"""Migration 0002 (analysis_usage): valid chain, offline SQL for both directions, real run."""

import importlib.util
import io
from pathlib import Path
from types import ModuleType

import sqlalchemy as sa
from alembic.config import Config
from alembic.operations import Operations
from alembic.runtime.migration import MigrationContext
from alembic.script import ScriptDirectory

from alembic import command

BACKEND = Path(__file__).resolve().parent.parent
MIGRATION = BACKEND / "alembic" / "versions" / "0002_analysis_usage.py"


def _config() -> Config:
    # No ini file: env.py's fileConfig() would otherwise reconfigure (and silence) test logging.
    cfg = Config()
    cfg.set_main_option("script_location", str(BACKEND / "alembic"))
    return cfg


def _load() -> ModuleType:
    spec = importlib.util.spec_from_file_location("migration_0002", MIGRATION)
    assert spec and spec.loader
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def test_revision_chain() -> None:
    script = ScriptDirectory.from_config(_config())
    rev = script.get_revision("0002")
    assert rev is not None and rev.down_revision == "0001"
    assert "0002" in {r.revision for r in script.walk_revisions()}
    assert len(script.get_heads()) == 1  # no accidental branch


def test_offline_sql_for_upgrade_and_downgrade() -> None:
    up = _config()
    up.output_buffer = io.StringIO()
    command.upgrade(up, "0001:0002", sql=True)
    sql = up.output_buffer.getvalue()
    assert "CREATE TABLE analysis_usage" in sql
    assert "uq_analysis_usage_user_day" in sql and "UNIQUE (user_id, day)" in sql
    assert "ON DELETE CASCADE" in sql
    assert "CREATE INDEX ix_analysis_usage_user_id ON analysis_usage (user_id)" in sql

    down = _config()
    down.output_buffer = io.StringIO()
    command.downgrade(down, "0002:0001", sql=True)
    dsql = down.output_buffer.getvalue()
    assert "DROP INDEX ix_analysis_usage_user_id" in dsql
    assert "DROP TABLE analysis_usage" in dsql


def test_upgrade_then_downgrade_really_run_on_sqlite() -> None:
    migration = _load()
    engine = sa.create_engine("sqlite+pysqlite://")
    with engine.begin() as conn:
        conn.execute(sa.text("CREATE TABLE users (id INTEGER PRIMARY KEY)"))
        with Operations.context(MigrationContext.configure(conn)):
            migration.upgrade()
        inspector = sa.inspect(conn)
        columns = {c["name"]: c for c in inspector.get_columns("analysis_usage")}
        assert set(columns) == {"id", "user_id", "day", "calls"}
        assert not columns["calls"]["nullable"] and not columns["day"]["nullable"]
        uniques = inspector.get_unique_constraints("analysis_usage")
        assert [u["column_names"] for u in uniques] == [["user_id", "day"]]
        assert [i["column_names"] for i in inspector.get_indexes("analysis_usage")] == [
            ["user_id"]
        ]
        fk = inspector.get_foreign_keys("analysis_usage")[0]
        assert fk["referred_table"] == "users" and fk["options"].get("ondelete") == "CASCADE"
        with Operations.context(MigrationContext.configure(conn)):
            migration.downgrade()
        assert "analysis_usage" not in sa.inspect(conn).get_table_names()
    engine.dispose()
