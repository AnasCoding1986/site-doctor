# Site Doctor on the open agentic web

A public website where agents run in the visitor's browser. It checks a web page for accessibility and search problems, suggests the words to fix them, and lets a person decide.

Made for the [Open Agentic Web Challenge](https://cognizant-agenticweb.devpost.com/). It follows the [open agentic web specification](https://github.com/cognizant-ai-labs/agentic-web/blob/main/docs/worldwide_agentic_web_mvp_spec.md).

## What is new compared with the GitHub Action

| | GitHub Action | This website |
|---|---|---|
| Where the AI runs | In a workflow, on Gemini | In the visitor's browser, on a provider they choose |
| What the AI writes | The whole HTML element, checked afterwards | Only words. Code puts them in place |
| Made-up claims | A person has to notice them | Every word that is not on the page is marked |
| Proof | No | Each fix quotes the line it is based on, and code checks that the line is there |
| For people who do not know HTML | No | A fix list in plain words to copy |
| New score | An estimate | The corrected page is checked again |
| Other agents | No | Any agentic website can call it |

Both use the same six checks.

## The agents

| Agent | Job | May use |
|---|---|---|
| `site_doctor` | Talks to the visitor, explains problems, hands out the work | `get_checkup`, `check_page`, `accept_fixes` |
| `fix_writer` | Writes the words | `get_checkup`, `suggest_fixes` |
| `claim_checker` | Looks for claims the page never made. It did not write the fixes and cannot change them | `get_checkup`, `flag_fix` |

`accept_fixes` always opens a dialog that shows each fix and its warnings. No agent can accept a fix alone.

## Use it from your own agentic website

Add `<this site's address>/site_doctor` to your agent's tools, and the site's origin to `allowed_peers`. Your agents get one action, `check_page`, which takes a public web address and only reads.

## Files

| Path | What it is |
|---|---|
| `site_doctor.hocon` | The agents. Source of `site_doctor.network.json` |
| `agent-manifest.json` | What other agent sites read first |
| `site-actions.js`, `bridge/bridge-actions.js` | The actions for this page's agents, and the one for other sites |
| `js/checks.js`, `js/fixes.js`, `js/checkup.js` | The checks, the rules for a fix, and the decisions. No AI |
| `js/recorded-run.js` | Fixes from a real run of the GitHub Action, for visitors without a key |
| `api/read.js` | Fetches a public page, because a browser may not read another site. It refuses private addresses |
| `runtime/` | The challenge's browser runtime, unchanged. See its `LICENSE.txt` |

## Build and test

You need Node.js 22 or newer.

```bash
npm install
npm test            # no key needed
npm run dev         # http://localhost:8080/
```

After a change to `site_doctor.hocon` or `agent-manifest.json`, build the published files with the script from the [agentic-web repository](https://github.com/cognizant-ai-labs/agentic-web):

```bash
node <agentic-web>/skills/agentify-website/scripts/build_network.mjs site_doctor.hocon --manifest agent-manifest.json
```

## Limits

- It reads the HTML a site sends, not what scripts add later. It warns when a page sends almost no text because scripts build it. Some sites block the reader. In both cases, paste the HTML.
- The agents cannot see pictures. They need a person to say what a picture shows.
- The word check finds new words, not every false sentence. That is why there is a second agent, and a person.
- Passing these checks does not prove WCAG compliance.
- Your messages and the checked page's text go to the AI provider you choose. Your key stays in your browser and goes only to that provider.

Built with help from Claude Code.
