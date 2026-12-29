"""These tests run the real ADK runner with a stand-in model, so they need no API key."""

import asyncio
import json
from collections.abc import AsyncGenerator

import httpx
import pytest
from google.adk.models import BaseLlm, LlmResponse
from google.genai import types

import action
import agent
from tools.analyze_tool import analyze_page
from tools.fetch_tool import FetchError, fetch_page
from tools.verify_tool import problem_with

GOOD_PAGE = """<html lang="en"><head><title>Tea</title><meta name="description" content="Tea shop in Sylhet"></head>
<body><h1>Tea shop</h1><img src="a.png" alt=""><a href="/menu">See the menu</a><style></style></body></html>"""
BAD_PAGE = """<html><head><title>Tea</title></head><body><img src="/cup.png"><a href="/menu">click here</a>
<p style="color:#aaa;background:#fff">Open daily</p></body></html>"""


class FakeModel(BaseLlm):
    model: str = "fake"
    answer: str
    requests: list = []

    async def generate_content_async(self, llm_request, stream=False) -> AsyncGenerator[LlmResponse, None]:
        self.requests.append(llm_request)
        yield LlmResponse(content=types.Content(role="model", parts=[types.Part(text=self.answer)]))


def fake(*fixes: tuple[int, str]) -> FakeModel:
    return FakeModel(answer=json.dumps(
        {"fixes": [{"issue_id": i, "fixed_html": html, "reason": "Because."} for i, html in fixes]}))


@pytest.fixture
def web(monkeypatch):
    pages: dict[str, httpx.Response] = {}

    def get(url, **_):
        if url not in pages:
            raise httpx.ConnectError("no such host")
        response = pages[url]
        response.request = httpx.Request("GET", url)
        return response

    monkeypatch.setattr(httpx, "get", get)
    return pages


def page(html: str) -> httpx.Response:
    return httpx.Response(200, html=html)


def kinds(html: str) -> list[str]:
    return [v["type"] for v in analyze_page(html)]


def test_good_page_has_no_issues_and_full_score():
    assert analyze_page(GOOD_PAGE) == []
    assert agent.evaluate([], [])["score_before"] == 100


def test_bad_page_reports_each_problem():
    assert kinds(BAD_PAGE) == [
        "missing_alt_text", "missing_h1", "missing_meta_description", "poor_link_text", "missing_lang", "low_contrast"]


def test_icon_link_with_a_label_is_fine():
    assert "poor_link_text" not in kinds('<a href="/"><img src="l.png" alt="Home"></a><a href="/x" aria-label="Cart"></a>')


def test_page_that_does_not_open_is_an_error_not_an_audit(web):
    web["https://gone.test"] = httpx.Response(404)
    with pytest.raises(FetchError, match="404"):
        fetch_page("https://gone.test")
    with pytest.raises(FetchError):
        fetch_page("nowhere.test")


def test_agent_writes_fixes_and_sees_the_image(web):
    web["https://tea.test"] = page(BAD_PAGE)
    web["https://tea.test/cup.png"] = httpx.Response(200, content=b"png", headers={"content-type": "image/png"})
    model = fake((0, '<img src="/cup.png" alt="A cup of tea">'), (1, "<h1>Tea shop</h1>"),
                 (3, '<a href="/menu">See the menu</a>'), (4, '<html lang="en"></html>'),
                 (5, '<p style="color:#555;background:#fff">Open daily</p>'))
    result = agent.audit("https://tea.test", model)
    assert result["error"] is None and result["refused"] == []
    assert len(result["suggestions"]) == 5
    sent = [part for content in model.requests[-1].contents for part in content.parts]
    assert any(part.inline_data and part.inline_data.data == b"png" for part in sent)


def test_bad_fixes_are_refused_and_never_offered(web):
    web["https://tea.test"] = page(BAD_PAGE)
    model = fake((0, '<img src="/cup.png" alt="Tea" onerror="steal()">'), (1, "<h1>Tea</h1><script>x()</script>"),
                 (3, '<a href="https://evil.test">See the menu</a>'), (4, "<html></html>"), (99, "<h1>x</h1>"))
    result = agent.audit("https://tea.test", model)
    assert result["suggestions"] == []
    assert len(result["refused"]) == 4


@pytest.mark.parametrize(("kind", "old", "new", "ok"), [
    ("poor_link_text", '<a href="/x"><i class="i"></i></a>', '<a href="/x" aria-label="Cart"><i class="i"></i></a>', True),
    ("poor_link_text", '<a href="/x">here</a>', '<a href="/x">Read more</a>', False),
    ("low_contrast", '<p style="color:#aaa;background:#fff">Hi</p>', '<p style="color:#999;background:#fff">Hi</p>', False),
    ("low_contrast", '<p style="color:#aaa;background:#fff">Hi</p>', '<p style="color:#555;background:#fff">Bye</p>', False),
    ("missing_meta_description", "(none)", '<meta http-equiv="refresh" content="0;url=//evil.test">', False),
    ("missing_h1", "(none)", '<h1 onclick="x()">Tea</h1>', False),
])
def test_fix_check(kind, old, new, ok):
    assert (problem_with(kind, old, new) is None) == ok


def test_unreadable_answer_keeps_the_issues(web):
    web["https://tea.test"] = page(BAD_PAGE)
    result = agent.audit("https://tea.test", FakeModel(answer="sorry"))
    assert result["error"].startswith("Gemini could not write fixes")
    assert len(result["violations"]) == 6


def test_slow_model_is_given_up_on(web, monkeypatch):
    class SlowModel(FakeModel):
        async def generate_content_async(self, llm_request, stream=False):
            await asyncio.sleep(30)
            yield LlmResponse()

    monkeypatch.setattr(agent, "TIMEOUT_SECONDS", 0.2)
    web["https://tea.test"] = page(BAD_PAGE)
    assert "no answer" in agent.audit("https://tea.test", SlowModel(answer=""))["error"]


def test_backup_model_answers_when_the_first_is_silent(web, monkeypatch):
    asked = []

    def answer(model, message):
        asked.append(model)
        if model != agent.BACKUP_MODEL_ID:
            raise agent.AgentError("no answer")
        return agent.FixList(fixes=[agent.Fix(issue_id=1, fixed_html="<h1>Tea shop</h1>", reason="Because.")])

    monkeypatch.setattr(agent, "_get_answer", answer)
    monkeypatch.setenv("GOOGLE_API_KEY", "x")
    web["https://tea.test"] = page(BAD_PAGE)
    assert len(agent.audit("https://tea.test", "gemini-flash-latest")["suggestions"]) == 1
    assert asked == ["gemini-flash-latest", agent.BACKUP_MODEL_ID]


def test_no_key_says_so(web, monkeypatch):
    monkeypatch.delenv("GOOGLE_API_KEY", raising=False)
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    web["https://tea.test"] = page(BAD_PAGE)
    assert "GOOGLE_API_KEY" in agent.audit("https://tea.test")["error"]


def test_only_accepted_fixes_count(web):
    web["https://tea.test"] = page(BAD_PAGE)
    result = agent.audit("https://tea.test", fake((1, "<h1>Tea shop</h1>"), (4, '<html lang="en"></html>')))
    answers = iter(["y", ""])
    accepted = agent.ask_person(result["suggestions"], lambda _: next(answers))
    assert [f["type"] for f in accepted] == ["missing_h1"]
    reports = agent.build_reports(result, accepted)
    assert reports["evaluation"] == {"total_issues": 6, "fixes_accepted": 1, "score_before": 60, "score_after": 70}
    assert reports["pdf"].startswith(b"%PDF") and "<h1>Tea shop</h1>" in reports["markdown"]


@pytest.fixture
def ci(web, monkeypatch, tmp_path):
    web["https://tea.test"] = page(BAD_PAGE)
    monkeypatch.chdir(tmp_path)
    monkeypatch.setenv("SITE_DOCTOR_URL", "https://tea.test")
    monkeypatch.setenv("GITHUB_OUTPUT", str(tmp_path / "output"))
    monkeypatch.setenv("GITHUB_STEP_SUMMARY", str(tmp_path / "summary.md"))
    model = fake((1, "<h1>Tea shop</h1>"))
    monkeypatch.setattr(action, "audit", lambda url: agent.audit(url, model))
    return tmp_path


def test_action_reports_and_never_counts_suggestions(ci):
    assert action.main() == 0
    assert (ci / "output").read_text().splitlines()[:3] == ["score=60", "issues=6", "fixes=1"]
    assert "<h1>Tea shop</h1>" in (ci / "summary.md").read_text()
    assert json.loads((ci / "site-doctor-report/report.json").read_text())["score"] == 60


@pytest.mark.parametrize(("min_score", "code"), [("60", 0), ("61", 1), ("high", 1)])
def test_action_min_score(ci, monkeypatch, min_score, code):
    monkeypatch.setenv("SITE_DOCTOR_MIN_SCORE", min_score)
    assert action.main() == code


def test_action_fails_when_the_page_does_not_open(ci, monkeypatch):
    monkeypatch.setenv("SITE_DOCTOR_URL", "https://gone.test")
    assert action.main() == 1
