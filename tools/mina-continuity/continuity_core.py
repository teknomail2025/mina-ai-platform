import re

PAUSE_PATTERN = re.compile(
    r"\b(onay|izin gerekiyor|karar vermen|şifre|parola|api anahtarı|secret|ödeme|satın alma|ücretli|production.?a deploy|merge et|lütfen seç)\b",
    re.IGNORECASE,
)


def requires_manual_pause(text: str) -> bool:
    """Return True when a response contains a phrase requiring human review."""
    return bool(PAUSE_PATTERN.search(text or ""))


def is_usable_handoff(
    before_count: int,
    after_count: int,
    generating: bool,
    summary: str,
) -> bool:
    """Reject stale/empty summaries and summaries captured during generation."""
    return after_count > before_count and not generating and bool((summary or "").strip())


def is_new_chat_ready(before_count: int, after_count: int, page_url: str) -> bool:
    """Require a ChatGPT page with fewer assistant messages before sending a handoff."""
    return "chatgpt.com" in (page_url or "") and after_count < before_count
