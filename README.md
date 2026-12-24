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

## What it checks

| Problem | Severity |
|---|---|
| Image without alt text | High |
| Missing or empty `<h1>` | High |
| Missing meta description | Medium |
| Link text that says nothing, such as "click here" | Medium |
| Missing page language | Medium |
| Low contrast, when an inline style sets both colours in hex | Medium |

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

Set `SITE_DOCTOR_MODEL` to use another Gemini model. Without a key you still get the full list of issues, but no fixes.

## Limits

- It reads the HTML the server sends. Content added later by JavaScript is not seen.
- It writes up to 20 fixes per page, and looks at up to 8 images.
- Passing these checks does not prove WCAG compliance.
- It suggests fixes. It does not change your website.
- The page and the images are sent to Google to write the fixes.
