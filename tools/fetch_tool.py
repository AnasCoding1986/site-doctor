import httpx


class FetchError(Exception):
    """The page could not be read, so there is nothing to audit."""


def fetch_page(url: str) -> tuple[str, str]:
    """Return the page's HTML and its final address after redirects."""
    if not url.startswith(("http://", "https://")):
        url = f"https://{url}"
    try:
        response = httpx.get(url, timeout=15.0, follow_redirects=True)
        response.raise_for_status()
    except httpx.TimeoutException as error:
        raise FetchError(f"{url} took too long to answer.") from error
    except httpx.HTTPStatusError as error:
        raise FetchError(f"{url} answered with status {error.response.status_code}.") from error
    except (httpx.HTTPError, httpx.InvalidURL) as error:
        raise FetchError(f"Could not open {url}. {error}") from error

    if "html" not in response.headers.get("content-type", "html"):
        raise FetchError(f"{url} is not a web page.")
    return response.text, str(response.url)
