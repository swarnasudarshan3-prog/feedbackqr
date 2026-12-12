"""Analytics overview + per-form analytics (dates controlled via explicit submitted_at)."""

from datetime import UTC, date, datetime, time, timedelta

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app.models import Form, FormStatus, SentimentLabel, User
from app.services import analytics_service
from tests.conftest import ALL_TYPES, API, make_form, make_response

P, N, NEG = SentimentLabel.positive, SentimentLabel.neutral, SentimentLabel.negative
OVERVIEW = f"{API}/analytics/overview"


def at(days_ago: int, hour: int = 12) -> datetime:
    """UTC datetime `days_ago` days before today at `hour`:00 (never in the future)."""
    d = datetime.now(UTC).date() - timedelta(days=days_ago)
    return datetime.combine(d, time(hour, 0), tzinfo=UTC)


def url(f: Form, days: int | None = None) -> str:
    return f"{API}/forms/{f.id}/analytics" + (f"?days={days}" if days is not None else "")


def day(days_ago: int) -> str:
    return (datetime.now(UTC).date() - timedelta(days=days_ago)).isoformat()


@pytest.fixture
def rich(db: Session, user: User) -> Form:
    f = make_form(db, user, status=FormStatus.published, questions=ALL_TYPES)
    make_response(
        db,
        f,
        {"rating": 5, "nps": 10, "choice": "Dine in", "text": "love"},
        at(0, 1),
        P,
        0.9,
        ["Service", "food"],
    )
    make_response(
        db, f, {"rating": 4, "nps": 8, "choice": "Dine in"}, at(0, 2), P, 0.5, ["service"]
    )
    make_response(db, f, {"rating": 3, "choice": "Takeaway"}, at(2), N, 0.0, [])
    make_response(
        db, f, {"rating": 1, "nps": 2, "text": "awful"}, at(2, 13), NEG, -0.9, ["slow", "Service"]
    )
    make_response(db, f, {"rating": 2, "text": "bad"}, at(5), NEG, -0.4, ["slow"])
    make_response(db, f, {"rating": 5}, at(6))  # unanalyzed
    make_response(db, f, {"rating": 1}, at(40), NEG, -1.0, ["ancient"])  # outside 30d window
    return f


# ------------------------------------------------------------------------------ auth
def test_analytics_requires_auth(client: TestClient, form: Form) -> None:
    assert client.get(OVERVIEW).status_code == 401
    assert client.get(url(form)).status_code == 401


# ---------------------------------------------------------------------------- overview
def test_overview_empty_user(client: TestClient, headers: dict[str, str]) -> None:
    body = client.get(OVERVIEW, headers=headers).json()
    assert body["total_forms"] == 0 and body["total_responses"] == 0
    assert body["avg_rating"] is None
    assert body["sentiment"] == {"positive": 0, "neutral": 0, "negative": 0, "unanalyzed": 0}
    assert len(body["responses_last_30_days"]) == 30
    assert all(d["count"] == 0 for d in body["responses_last_30_days"])


def test_overview_counts(
    client: TestClient, user: User, rich: Form, headers: dict[str, str]
) -> None:
    body = client.get(OVERVIEW, headers=headers).json()
    assert body["total_forms"] == 1
    assert body["total_responses"] == 7
    assert body["sentiment"] == {"positive": 2, "neutral": 1, "negative": 3, "unanalyzed": 1}
    # ratings 5,4,3,1,2,5,1 -> mean 3.0
    assert body["avg_rating"] == 3.0
    days = body["responses_last_30_days"]
    assert days[-1]["date"] == day(0) and days[0]["date"] == day(29)
    assert [d["date"] for d in days] == sorted(d["date"] for d in days)
    by_date = {d["date"]: d["count"] for d in days}
    assert (
        by_date[day(0)] == 2
        and by_date[day(2)] == 2
        and by_date[day(5)] == 1
        and by_date[day(6)] == 1
    )
    assert by_date[day(1)] == 0 and by_date[day(3)] == 0  # zero-filled
    assert day(40) not in by_date
    assert sum(by_date.values()) == 6  # the 40-day-old one is outside the window


def test_overview_is_scoped_to_current_user(
    client: TestClient,
    db: Session,
    user: User,
    other_user: User,
    rich: Form,
    other_headers: dict[str, str],
) -> None:
    mine = client.get(OVERVIEW, headers=other_headers).json()
    assert mine["total_forms"] == 0 and mine["total_responses"] == 0 and mine["avg_rating"] is None
    f2 = make_form(db, other_user, questions=ALL_TYPES)
    make_response(db, f2, {"rating": 2}, at(0))
    body = client.get(OVERVIEW, headers=other_headers).json()
    assert body["total_forms"] == 1 and body["total_responses"] == 1 and body["avg_rating"] == 2.0


def test_overview_multiple_forms(
    client: TestClient, db: Session, user: User, rich: Form, headers: dict[str, str]
) -> None:
    f2 = make_form(db, user, title="two", questions=ALL_TYPES)
    make_response(db, f2, {"rating": 5}, at(1), P, 1.0)
    body = client.get(OVERVIEW, headers=headers).json()
    assert body["total_forms"] == 2 and body["total_responses"] == 8
    assert body["sentiment"]["positive"] == 3


def test_overview_avg_rating_rounds_to_two_places(
    client: TestClient, db: Session, user: User, headers: dict[str, str]
) -> None:
    f = make_form(db, user, questions=ALL_TYPES)
    for r in (5, 4, 4):
        make_response(db, f, {"rating": r}, at(0))
    assert client.get(OVERVIEW, headers=headers).json()["avg_rating"] == 4.33


def test_overview_avg_ignores_nps_answers(
    client: TestClient, db: Session, user: User, headers: dict[str, str]
) -> None:
    f = make_form(db, user, questions=ALL_TYPES)
    make_response(db, f, {"nps": 10}, at(0))
    assert client.get(OVERVIEW, headers=headers).json()["avg_rating"] is None


# ------------------------------------------------------------------------- form analytics
def test_form_analytics_full_shape(client: TestClient, rich: Form, headers: dict[str, str]) -> None:
    r = client.get(url(rich), headers=headers)
    assert r.status_code == 200
    body = r.json()
    assert set(body) == {
        "form_id",
        "total_responses",
        "avg_rating",
        "sentiment_distribution",
        "volume",
        "sentiment_trend",
        "questions",
        "top_themes",
        "recent_negative",
    }
    assert body["form_id"] == rich.id
    assert body["total_responses"] == 6  # default 30 days excludes the 40-day-old one
    assert body["sentiment_distribution"] == {
        "positive": 2,
        "neutral": 1,
        "negative": 2,
        "unanalyzed": 1,
    }
    assert body["avg_rating"] == 3.33  # (5+4+3+1+2+5)/6


def test_form_analytics_volume_zero_filled_and_ordered(
    client: TestClient, rich: Form, headers: dict[str, str]
) -> None:
    body = client.get(url(rich, 7), headers=headers).json()
    dates = [v["date"] for v in body["volume"]]
    assert dates == [day(i) for i in range(6, -1, -1)]
    assert [t["date"] for t in body["sentiment_trend"]] == dates
    counts = {v["date"]: v["count"] for v in body["volume"]}
    assert (
        counts[day(0)] == 2 and counts[day(2)] == 2 and counts[day(5)] == 1 and counts[day(6)] == 1
    )
    assert counts[day(1)] == counts[day(3)] == counts[day(4)] == 0
    assert sum(counts.values()) == body["total_responses"] == 6


def test_form_analytics_trend_by_label(
    client: TestClient, rich: Form, headers: dict[str, str]
) -> None:
    trend = {
        t["date"]: t for t in client.get(url(rich, 7), headers=headers).json()["sentiment_trend"]
    }
    assert trend[day(0)] == {"date": day(0), "positive": 2, "neutral": 0, "negative": 0}
    assert trend[day(2)] == {"date": day(2), "positive": 0, "neutral": 1, "negative": 1}
    assert trend[day(6)] == {
        "date": day(6),
        "positive": 0,
        "neutral": 0,
        "negative": 0,
    }  # unanalyzed omitted


def test_form_analytics_window_boundaries(
    client: TestClient, rich: Form, headers: dict[str, str]
) -> None:
    one = client.get(url(rich, 1), headers=headers).json()
    assert len(one["volume"]) == 1 and one["total_responses"] == 2
    wide = client.get(url(rich, 365), headers=headers).json()
    assert len(wide["volume"]) == 365 and wide["total_responses"] == 7
    assert wide["sentiment_distribution"]["negative"] == 3
    # day 5 is inside a 6-day window and outside a 5-day one
    assert (
        client.get(url(rich, 5), headers=headers).json()["total_responses"] == 4
    )  # days 0..4 -> 2 + 2
    assert client.get(url(rich, 6), headers=headers).json()["total_responses"] == 5


def test_form_analytics_question_stats(
    client: TestClient, rich: Form, headers: dict[str, str]
) -> None:
    qs = {q["type"]: q for q in client.get(url(rich), headers=headers).json()["questions"]}
    assert list(qs) == ["rating", "nps", "choice", "text"]  # position order
    assert qs["rating"]["avg"] == 3.33
    assert qs["rating"]["distribution"] == {"5": 2, "4": 1, "3": 1, "1": 1, "2": 1}
    assert qs["nps"]["avg"] == pytest.approx(6.67, abs=0.01)  # (10+8+2)/3
    assert qs["nps"]["distribution"] == {"10": 1, "8": 1, "2": 1}
    assert qs["choice"]["avg"] is None
    assert qs["choice"]["distribution"] == {"Dine in": 2, "Takeaway": 1}
    assert qs["text"]["avg"] is None and qs["text"]["distribution"] == {}
    assert qs["rating"]["label"] == "How was it?" and isinstance(qs["rating"]["question_id"], int)


def test_form_analytics_top_themes(client: TestClient, rich: Form, headers: dict[str, str]) -> None:
    themes = client.get(url(rich), headers=headers).json()["top_themes"]
    # case-insensitive merge (display text comes from the newest response), sorted by count desc
    # then name; "ancient" is outside the window
    assert themes == [
        {"theme": "service", "count": 3},
        {"theme": "slow", "count": 2},
        {"theme": "food", "count": 1},
    ]
    wide = client.get(url(rich, 365), headers=headers).json()["top_themes"]
    assert {"theme": "ancient", "count": 1} in wide


def test_top_themes_limited_to_ten(
    client: TestClient, db: Session, user: User, headers: dict[str, str]
) -> None:
    f = make_form(db, user, questions=ALL_TYPES)
    make_response(db, f, {"rating": 3}, at(0), N, 0.0, [f"theme{i:02d}" for i in range(15)])
    themes = client.get(url(f), headers=headers).json()["top_themes"]
    assert len(themes) == 10


def test_form_analytics_recent_negative(
    client: TestClient, db: Session, user: User, headers: dict[str, str]
) -> None:
    f = make_form(db, user, questions=ALL_TYPES)
    ids = [
        make_response(db, f, {"rating": 1, "text": f"bad {i}"}, at(i % 3, 8 + i), NEG, -0.5).id
        for i in range(7)
    ]
    make_response(db, f, {"rating": 5}, at(0), P, 0.9)
    body = client.get(url(f), headers=headers).json()
    recent = body["recent_negative"]
    assert len(recent) == 5
    assert all(r["sentiment"]["label"] == "negative" for r in recent)
    stamps = [r["submitted_at"] for r in recent]
    assert stamps == sorted(stamps, reverse=True)
    assert {r["id"] for r in recent} <= set(ids)
    assert recent[0]["answers"] and recent[0]["answers"][0]["question_type"] == "rating"


def test_form_analytics_empty_form(client: TestClient, form: Form, headers: dict[str, str]) -> None:
    body = client.get(url(form, 14), headers=headers).json()
    assert body["total_responses"] == 0 and body["avg_rating"] is None
    assert body["sentiment_distribution"] == {
        "positive": 0,
        "neutral": 0,
        "negative": 0,
        "unanalyzed": 0,
    }
    assert len(body["volume"]) == 14 and all(v["count"] == 0 for v in body["volume"])
    assert body["top_themes"] == [] and body["recent_negative"] == []
    assert len(body["questions"]) == 4
    assert all(q["distribution"] == {} for q in body["questions"])


def test_form_analytics_form_without_questions(
    client: TestClient, db: Session, user: User, headers: dict[str, str]
) -> None:
    f = make_form(db, user, title="bare")
    body = client.get(url(f), headers=headers).json()
    assert body["questions"] == [] and body["total_responses"] == 0


@pytest.mark.parametrize("days", ["0", "-1", "366", "abc", "1.5"])
def test_form_analytics_bad_days(
    client: TestClient, form: Form, headers: dict[str, str], days: str
) -> None:
    r = client.get(f"{API}/forms/{form.id}/analytics?days={days}", headers=headers)
    assert r.status_code == 422
    assert r.json()["error"]["code"] == "validation_error"


def test_form_analytics_isolation(
    client: TestClient,
    db: Session,
    other_user: User,
    rich: Form,
    headers: dict[str, str],
    other_headers: dict[str, str],
) -> None:
    assert client.get(url(rich), headers=other_headers).status_code == 404
    assert client.get(f"{API}/forms/987654/analytics", headers=headers).status_code == 404
    # another user's responses never leak into my numbers
    f2 = make_form(db, other_user, questions=ALL_TYPES)
    make_response(db, f2, {"rating": 1}, at(0), NEG, -1.0, ["leak"])
    mine = client.get(url(rich), headers=headers).json()
    assert mine["total_responses"] == 6 and "leak" not in str(mine["top_themes"])


def test_text_answers_do_not_break_numeric_stats(
    client: TestClient, db: Session, user: User, headers: dict[str, str]
) -> None:
    f = make_form(db, user, questions=ALL_TYPES)
    resp = make_response(db, f, {"rating": 4}, at(0))
    from app.models import Answer

    db.add(Answer(response_id=resp.id, question_id=f.questions[0].id + 0, value="not-json"))
    db.commit()
    body = client.get(url(f), headers=headers).json()
    rating = body["questions"][0]
    assert rating["avg"] == 4.0  # the corrupt row is ignored for the mean
    assert "not-json" in rating["distribution"]


# ------------------------------------------------------------------------ pure helpers
def test_numeric_mean_helper() -> None:
    assert analytics_service._numeric_mean([]) is None
    assert analytics_service._numeric_mean([("3", 2), ("5", 1)]) == 3.67
    assert analytics_service._numeric_mean([("true", 1), ('"x"', 1), ("bad", 1), (None, 1)]) is None  # type: ignore[list-item]
    assert analytics_service._numeric_mean([("2.5", 2)]) == 2.5


def test_label_key_helper() -> None:
    assert analytics_service._label_key(None) == "unanalyzed"
    assert analytics_service._label_key(SentimentLabel.negative) == "negative"
    assert analytics_service._label_key("positive") == "positive"


def test_window_helper_is_ascending_and_ends_today() -> None:
    dates, start = analytics_service._window(3)
    today: date = analytics_service._today_utc()
    assert dates == [today - timedelta(days=2), today - timedelta(days=1), today]
    assert start == datetime.combine(dates[0], time.min, tzinfo=UTC)


def test_top_themes_ignores_non_list_and_blank(db: Session, user: User) -> None:
    f = make_form(db, user, questions=ALL_TYPES)
    a = make_response(db, f, {"rating": 3}, at(0), N, 0.0, ["  ", "ok"])
    b = make_response(db, f, {"rating": 3}, at(0), N, 0.0)
    b.themes = {"weird": "dict"}
    db.commit()
    assert a.id != b.id
    out = analytics_service._top_themes(db, f.id, at(1))
    assert [(t.theme, t.count) for t in out] == [("ok", 1)]


def test_timezone_bucketing_uses_utc_day(
    client: TestClient, db: Session, user: User, headers: dict[str, str]
) -> None:
    f = make_form(db, user, questions=ALL_TYPES)
    make_response(db, f, {"rating": 3}, at(1, 23).replace(minute=59))
    make_response(db, f, {"rating": 3}, at(0, 0))
    vol = {v["date"]: v["count"] for v in client.get(url(f, 3), headers=headers).json()["volume"]}
    assert vol[day(1)] == 1 and vol[day(0)] == 1
