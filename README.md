# Site Doctor

Site Doctor reads a web page, finds accessibility and SEO problems, and has Gemini write the fixes. You decide which fixes to keep, and it gives you a PDF report.

It started as a course capstone project.

## How it works

1. **Read** the page.
2. **Check** it with plain code, so the same page always gives the same result.
3. **Write fixes** with a [Google ADK](https://adk.dev) agent running on Gemini. For missing alt text it sends the image too, so the model describes what it sees.
4. **Verify** each fix with code. A fix is dropped if it does not solve the problem, or if it changes anything else, such as a link address or a script.
5. **Ask you.** Nothing is accepted until you say so.
6. **Report** as PDF and Markdown, with a score now and an estimate with the accepted fixes.

Step 4 matters because the page is untrusted text and a model can be wrong or misled.

## Example

These fixes come from [a real run](https://github.com/AnasCoding1986/site-doctor/actions/runs/52557658005) on the [sample page](tests/pages/demo.html). The page scored 60/100 with six issues, and all six fixes passed the check.

| Problem | Fix written by Gemini |
|---|---|
| Image without alt text | `<img src="photo1.png" alt="A red mug of hot tea with steam rising from it"/>` |
| Missing `<h1>` | `<h1>Sylhet Tea House</h1>` |
| Link text that says nothing | `<a href="/menu">view our menu</a>` |
| Low contrast | `<p style="color: #555; background: #fff">Open daily from 8 am to 10 pm</p>` |

The model can still get facts wrong. In the same run it called the shop's tea "famous", which the page never says. That is why a person decides.

## What it checks

| Problem | Severity |
|---|---|
| Image without alt text | High |
| Missing or empty `<h1>` | High |
| Missing meta description | Medium |
| Link text that says nothing, such as "click here" | Medium |
| Missing page language | Medium |
| Low contrast, when an inline style sets both colours in hex | Medium |

## Website with agents in the browser

[`web/`](web/) holds a second version, made for the Open Agentic Web Challenge. Three agents run in the visitor's browser: one talks, one writes the fixes and one looks for claims the page never made.

## Run it

You need [uv](https://docs.astral.sh/uv/) and a [Gemini API key](https://aistudio.google.com/apikey).

```bash
git clone https://github.com/AnasCoding1986/site-doctor
cd site-doctor
uv sync
```

Create a file named `.env` with your key. Git ignores this file.

```
GOOGLE_API_KEY=your_key_here
```

```bash
uv run streamlit run app.py                    # web page
uv run python agent.py https://example.com     # terminal
uv run pytest                                  # tests, no key needed
```

Set `SITE_DOCTOR_MODEL` to use another Gemini model. If it does not answer within 90 seconds, a lighter one is tried. Without a key you still get the full list of issues, but no fixes.

## Use it as a GitHub Action

[![Tests](https://github.com/AnasCoding1986/site-doctor/actions/workflows/tests.yml/badge.svg)](https://github.com/AnasCoding1986/site-doctor/actions/workflows/tests.yml)

Check your site on every push. The report appears on the workflow run page.

```yaml
name: Accessibility
on: push

jobs:
  site-doctor:
    runs-on: ubuntu-latest
    steps:
      - uses: AnasCoding1986/site-doctor@v1
        with:
          url: https://example.com
          google-api-key: ${{ secrets.GOOGLE_API_KEY }}
          min-score: 80
```

Add your Gemini key under **Settings > Secrets and variables > Actions** as `GOOGLE_API_KEY`. Leave out `google-api-key` to get only the list of issues, and `min-score` if the workflow should never fail because of the score.

The action gives you `score`, `issues`, `fixes` and `report` as outputs. Fixes are only suggested here: nobody is there to accept them, so they do not change the score.

## Limits

- It reads the HTML the server sends. Content added later by JavaScript is not seen.
- It writes up to 20 fixes per page, and looks at up to 8 images.
- Passing these checks does not prove WCAG compliance.
- It suggests fixes. It does not change your website.
- The page and the images are sent to Google to write the fixes.
