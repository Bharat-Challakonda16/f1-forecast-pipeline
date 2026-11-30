"""FIA documents, GDELT headlines and news feeds: parsing and landing (no network)."""

from __future__ import annotations

import json
from datetime import UTC, date, datetime

import pytest

from f1_forecast.ingest import fia_docs, news
from f1_forecast.ingest.http import DownloadError, LocalStore
from f1_forecast.ingest.openf1 import parquet_to_records
from f1_forecast.ingest.weather_forecast import Weekend

CH = fia_docs.CHAMPIONSHIP
SEASON_PATH = f"{CH}/season/season-2026-2072"


def row(no: int, title: str, file: str, when: str = "04.04.26 02:00") -> str:
    return f"""
<li class="document-row key-{no}">
<div class="node">
  <a href="/system/files/decision-document/{file}" download target="_blank">
  <div class="title"><div class="field field-name-title-field"><div class="field-items">
  <div class="field-item even">Doc {no} - {title}</div></div></div></div>
  <div class="published"><div class="field-item even">Published on
  <span  class="date-display-single">{when}</span> CET</div></div>
  </a>
</div>
</li>"""


EVENT_PAGE = (
    f'<select><option value="{SEASON_PATH}/event/Japanese%20Grand%20Prix">Japanese GP</option>'
    f'<option value="{SEASON_PATH}/event/Qatar%20Grand%20Prix">Qatar GP</option></select>'
    + row(3, "Car Presentation Submissions", "2026_x_-_car_presentation_submissions.pdf")
    + row(2, "Curfew", "2026_x_-_curfew.pdf")
    + row(1, "Infringement - Qualifying Deleted Lap Times", "2026_x_-_deleted.pdf")
)
ROOT_PAGE = (
    f'<option value="{CH}/season/season-2026-2072">2026</option>'
    f'<option value="{CH}/season/season-2025-2071">2025</option>'
    f'<option value="{CH}/season/season-2015-249">2015</option>'
)


def test_parse_seasons_events_documents():
    assert fia_docs.parse_seasons(ROOT_PAGE) == {
        2026: f"{CH}/season/season-2026-2072",
        2025: f"{CH}/season/season-2025-2071",
        2015: f"{CH}/season/season-2015-249",
    }
    assert fia_docs.parse_events(EVENT_PAGE, SEASON_PATH) == [
        "Japanese Grand Prix",
        "Qatar Grand Prix",
    ]
    docs = fia_docs.parse_documents(EVENT_PAGE)
    assert [d["doc_no"] for d in docs] == [3, 2, 1]
    assert docs[0] == {
        "doc_no": 3,
        "title": "Car Presentation Submissions",
        "url": "https://www.fia.com/system/files/decision-document/"
        "2026_x_-_car_presentation_submissions.pdf",
        "published": "04.04.26 02:00",
        "published_tz": "CET",
    }


@pytest.mark.parametrize(
    ("title", "keep"),
    [
        ("Car Presentation Submissions", True),
        ("New PU elements for this Competition", True),
        ("Entry List V2", True),
        ("Infringement - Car 55 - Impeding of Car 44", True),
        ("Decision - Car 27 - Start Procedure Infringement", True),
        ("Infringement - Qualifying Deleted Lap Times", False),
        ("Curfew", False),
        ("P1 Classification", False),
    ],
)
def test_keep_text(title, keep):
    assert fia_docs.keep_text(title) is keep


class FakeClient:
    def __init__(self, pages: dict[str, bytes]):
        self.pages = pages
        self.calls: list[str] = []
        self.stats: dict = {}

    def fetch(self, url, params=None, *, cost=1.0):
        self.calls.append(url)
        for k, v in self.pages.items():
            if url.endswith(k):
                return v
        raise DownloadError(f"404 {url}", status=404)


def test_land_event_lists_once_and_extracts_kept_pdfs(tmp_path, monkeypatch):
    monkeypatch.setattr(fia_docs, "pdf_pages", lambda data: ["page one", "page two"])
    store = LocalStore(tmp_path)
    client = FakeClient({"Japanese%20Grand%20Prix": EVENT_PAGE.encode(), ".pdf": b"%PDF"})
    now = datetime(2026, 4, 5, 9, tzinfo=UTC)
    budget = fia_docs.Budget(None)
    s = fia_docs.land_event(
        store, client, 2026, SEASON_PATH, "Japanese Grand Prix", now, budget, refresh=True
    )
    assert s == {"lists": 1, "texts": 1, "failed": 0}  # only the upgrade list is kept
    (text_file,) = (tmp_path / "fia/doc_text/2026/japanese_grand_prix").iterdir()
    rows = parquet_to_records(text_file.read_bytes())
    assert [r["page"] for r in rows] == ["1", "2"]
    assert rows[0]["title"] == "Car Presentation Submissions"
    assert rows[0]["published"] == "04.04.26 02:00"

    # same list again: nothing new is written or downloaded
    client.calls.clear()
    s = fia_docs.land_event(
        store, client, 2026, SEASON_PATH, "Japanese Grand Prix", now, budget, refresh=True
    )
    assert s == {"lists": 0, "texts": 0, "failed": 0}
    assert len(client.calls) == 1  # just the list page

    # an older season that is already listed is not fetched at all
    client.calls.clear()
    fia_docs.land_event(
        store, client, 2026, SEASON_PATH, "Japanese Grand Prix", now, budget, refresh=False
    )
    assert client.calls == []


def test_budget_stops_pdf_downloads(tmp_path, monkeypatch):
    monkeypatch.setattr(fia_docs, "pdf_pages", lambda data: ["x"])
    client = FakeClient({"Japanese%20Grand%20Prix": EVENT_PAGE.encode(), ".pdf": b"%PDF"})
    budget = fia_docs.Budget(0)
    s = fia_docs.land_event(
        LocalStore(tmp_path),
        client,
        2026,
        SEASON_PATH,
        "Japanese Grand Prix",
        datetime(2026, 4, 5, tzinfo=UTC),
        budget,
        refresh=True,
    )
    assert s["texts"] == 0


# --------------------------------------------------------------------------- GDELT


def test_windows_cover_weekend_in_whole_day_chunks():
    w = news.windows(date(2024, 3, 2), before=10, after=1, today=date(2026, 1, 1))
    assert w[0][0] == datetime(2024, 2, 21, tzinfo=UTC)
    assert w[-1][1] == datetime(2024, 3, 4, tzinfo=UTC)
    assert len(w) == 3  # 12 days in chunks of 4
    assert all(b == a for (_, b), (a, _) in zip(w, w[1:], strict=False))


def test_windows_stop_before_today():
    w = news.windows(date(2026, 12, 6), before=10, after=1, today=date(2026, 11, 30))
    assert w[-1][1] == datetime(2026, 11, 30, tzinfo=UTC)  # only whole days already over


GDELT_CFG = {
    "base_url": "https://gdelt.test/doc",
    "query": "q",
    "max_records": 3,
    "window_days_before": 1,
    "window_days_after": 0,
}


class FakeGdelt:
    """Returns 3 articles (the cap) for slots longer than 1 day, else 1."""

    def __init__(self, refuse_after: int | None = None):
        self.calls = 0
        self.refuse_after = refuse_after
        self.stats: dict = {}

    def fetch(self, url, params=None, *, cost=1.0):
        self.calls += 1
        if self.refuse_after is not None and self.calls > self.refuse_after:
            raise DownloadError("429", status=429)
        s = datetime.strptime(params["startdatetime"], "%Y%m%d%H%M%S")
        e = datetime.strptime(params["enddatetime"], "%Y%m%d%H%M%S")
        n = 3 if (e - s).total_seconds() > 86400 else 1
        arts = [
            {"url": f"u{s:%d%H}{i}", "title": "t", "seendate": f"{s:%Y%m%dT%H%M%S}Z"}
            for i in range(n)
        ]
        return json.dumps({"articles": arts}).encode()


def test_gdelt_splits_capped_slots():
    arts = news.gdelt_articles(
        FakeGdelt(), GDELT_CFG, datetime(2024, 3, 1, tzinfo=UTC), datetime(2024, 3, 3, tzinfo=UTC)
    )
    assert len(arts) == 2  # 2-day slot capped -> two 1-day slots of 1 article


def test_land_gdelt_once_and_stops_on_refusal(tmp_path):
    store = LocalStore(tmp_path)
    wk = Weekend(2024, 1, "bahrain", 0, 0, date(2024, 2, 29), date(2024, 3, 2))
    assert news.land_gdelt(store, FakeGdelt(), GDELT_CFG, [wk], date(2026, 1, 1)) == 1
    files = list((tmp_path / "gdelt/headlines/2024_01").iterdir())
    rows = parquet_to_records(files[0].read_bytes())
    assert rows[0]["season"] == "2024" and rows[0]["url"]
    # landed windows are never fetched again
    g = FakeGdelt()
    assert news.land_gdelt(store, g, GDELT_CFG, [wk], date(2026, 1, 1)) == 0
    assert g.calls == 0
    # a refusal ends the run quietly
    wk2 = Weekend(2024, 2, "jeddah", 0, 0, date(2024, 3, 7), date(2024, 3, 9))
    assert (
        news.land_gdelt(store, FakeGdelt(refuse_after=0), GDELT_CFG, [wk2], date(2026, 1, 1)) == 0
    )


# --------------------------------------------------------------------------- feeds

FEED = b"""<?xml version="1.0"?><rss><channel>
<item><title>Stroll a doubt for Abu Dhabi</title><link>https://a.test/1</link><guid>1</guid>
<pubDate>Mon, 30 Nov 2026 10:36:11 +0000</pubDate><category>Formula 1</category>
<description><![CDATA[<p>Lance Stroll is a fitness doubt &amp; more</p>]]></description></item>
<item><title>Second</title><link>https://a.test/2</link>
<pubDate>Mon, 30 Nov 2026 09:00:00 +0100</pubDate></item>
</channel></rss>"""


def test_parse_feed():
    items = news.parse_feed(FEED, max_chars=20)
    assert items[0]["title"] == "Stroll a doubt for Abu Dhabi"
    assert items[0]["published_utc"] == "2026-11-30T10:36:11+00:00"
    assert items[0]["summary"] == "Lance Stroll is a fi"  # cut, tags and entities removed
    assert items[0]["categories"] == "Formula 1"
    assert items[1]["guid"] == "https://a.test/2"  # no guid: the link
    assert items[1]["published_utc"] == "2026-11-30T08:00:00+00:00"


def test_land_feeds_saves_only_new_items(tmp_path):
    store = LocalStore(tmp_path)
    cfg = {"summary_max_chars": 300, "feeds": [{"name": "a", "url": "https://a.test/rss"}]}
    client = FakeClient({"rss": FEED})
    assert news.land_feeds(store, client, cfg, datetime(2026, 11, 30, 12, tzinfo=UTC)) == {"a": 2}
    assert news.land_feeds(store, client, cfg, datetime(2026, 11, 30, 18, tzinfo=UTC)) == {"a": 0}
    broken = FakeClient({})
    assert news.land_feeds(store, broken, cfg, datetime(2026, 11, 30, 18, tzinfo=UTC)) == {"a": -1}
