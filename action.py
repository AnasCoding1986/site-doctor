"""Entry point for the GitHub Action.

Nobody is there to accept fixes in CI, so the fixes are only suggested and never counted in the score.
"""

import json
import os
import sys
from pathlib import Path

from agent import audit, evaluate
from report import fence, title_of
from tools.fetch_tool import FetchError


def annotate(level: str, text: str) -> None:
    """Show a message on the workflow run page."""
    escaped = text.replace("%", "%25").replace("\r", "%0D").replace("\n", "%0A")
    print(f"::{level} title=Site Doctor::{escaped}")


def summary(result: dict, score: int) -> str:
    lines = [f"# Site Doctor: {score}/100", "", f"Page: {result['url']}  ",
             f"Issues: {len(result['violations'])}", ""]
    if result["error"]:
        lines += [f"**No suggested fixes.** {result['error']}", ""]
    if result["suggestions"]:
        lines += ["## Suggested fixes", "", "Written by Gemini and checked by code. Read each one before you use it.", ""]
        for fix in result["suggestions"]:
            lines += [f"### {title_of(fix)} ({fix['severity']})", "", fix["reason"], "",
                      "Before:", *fence(fix["original"]), "After:", *fence(fix["fixed"]), ""]
    if result["refused"]:
        lines += [f"{len(result['refused'])} more suggestions failed the check and were dropped.", ""]
    lines += ["## All issues", ""]
    if not result["violations"]:
        lines += ["No issues found by these checks.", ""]
    for issue in result["violations"]:
        lines += [f"### {title_of(issue)} ({issue['severity']})", "", issue["suggestion"], *fence(issue["element"]), ""]
    return "\n".join(lines)


def write_output(name: str, value: object) -> None:
    if path := os.getenv("GITHUB_OUTPUT"):
        with open(path, "a", encoding="utf-8") as file:
            file.write(f"{name}={value}\n")


def main() -> int:
    url = os.environ["SITE_DOCTOR_URL"].strip()
    try:
        min_score = int(os.getenv("SITE_DOCTOR_MIN_SCORE") or 0)
    except ValueError:
        annotate("error", "min-score must be a whole number from 0 to 100.")
        return 1

    try:
        result = audit(url)
    except FetchError as error:
        annotate("error", str(error))
        return 1

    score = evaluate(result["violations"], [])["score_before"]
    text = summary(result, score)
    folder = Path("site-doctor-report")
    folder.mkdir(exist_ok=True)
    (folder / "report.md").write_text(text, encoding="utf-8")
    (folder / "report.json").write_text(json.dumps({"score": score, **result}, ensure_ascii=False, indent=2), encoding="utf-8")
    if path := os.getenv("GITHUB_STEP_SUMMARY"):
        with open(path, "a", encoding="utf-8") as file:
            file.write(text[:900_000])  # GitHub refuses a summary over 1 MB

    write_output("score", score)
    write_output("issues", len(result["violations"]))
    write_output("fixes", len(result["suggestions"]))
    write_output("report", folder)

    print(f"{url}: {score}/100, {len(result['violations'])} issues, {len(result['suggestions'])} suggested fixes")
    for fix in result["suggestions"]:
        print(f"  {fix['type']}: {' '.join(fix['fixed'].split())[:300]}")
    for fix in result["refused"]:
        print(f"  dropped {fix['type']}: {fix['problem']}")
    if result["error"]:
        annotate("warning", result["error"])
    if score < min_score:
        annotate("error", f"The score is {score}. This workflow needs at least {min_score}.")
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
