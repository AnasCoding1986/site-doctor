import streamlit as st

from agent import audit, build_reports
from tools.fetch_tool import FetchError


def name_of(item: dict) -> str:
    return item["type"].replace("_", " ").capitalize()


st.set_page_config(page_title="Site Doctor", page_icon="🏥", layout="centered")
st.title("🏥 Site Doctor")
st.write("Finds accessibility and SEO problems on a page. Gemini writes the fixes, and you decide which to keep.")

with st.form("audit"):
    url = st.text_input("Website URL", placeholder="https://example.com")
    submitted = st.form_submit_button("Analyze website", type="primary")

if submitted and url.strip():
    st.session_state.pop("result", None)
    with st.spinner("Reading the page and writing fixes..."):
        try:
            st.session_state.result = audit(url.strip())
            st.session_state.run = st.session_state.get("run", 0) + 1
        except FetchError as error:
            st.error(str(error))

result = st.session_state.get("result")
if result:
    if result["error"]:
        st.warning(result["error"])

    scores = st.container()

    if result["suggestions"]:
        st.subheader("Suggested fixes")
    accepted = []
    for i, fix in enumerate(result["suggestions"]):
        with st.container(border=True):
            st.markdown(f"**{name_of(fix)}** · {fix['severity']}")
            st.text(fix["reason"])
            st.code(fix["original"], language="html", wrap_lines=True)
            st.code(fix["fixed"], language="html", wrap_lines=True)
            if st.checkbox("Accept this fix", key=f"fix-{st.session_state.run}-{i}"):
                accepted.append(fix)

    if result["refused"]:
        with st.expander(f"Dropped by the automatic check: {len(result['refused'])}"):
            for fix in result["refused"]:
                st.text(f"{name_of(fix)}: {fix['problem']}")

    st.subheader(f"Issues found: {len(result['violations'])}")
    if not result["violations"]:
        st.success("No issues found by these checks.")
    for violation in result["violations"]:
        with st.expander(f"{name_of(violation)} · {violation['severity']}"):
            st.text(violation["suggestion"])
            st.code(violation["element"], language="html", wrap_lines=True)

    reports = build_reports(result, accepted)
    evaluation = reports["evaluation"]
    with scores:
        issues, kept, now, after = st.columns(4)
        issues.metric("Issues", evaluation["total_issues"])
        kept.metric("Fixes accepted", evaluation["fixes_accepted"])
        now.metric("Score now", f"{evaluation['score_before']}/100")
        after.metric("With fixes", f"{evaluation['score_after']}/100")
    st.download_button("Download PDF report", reports["pdf"], "site_doctor_report.pdf", "application/pdf")
    st.download_button("Download Markdown report", reports["markdown"], "site_doctor_report.md", "text/markdown")
