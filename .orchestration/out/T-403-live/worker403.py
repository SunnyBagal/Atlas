"""The normal worker, but arXiv is replaced by synthetic answers. No request leaves the computer."""
import asyncio
from urllib.parse import parse_qs, urlsplit
from xml.sax.saxutils import escape
from atlas.agents.prism import arxiv
from atlas.worker import main

def entry(i, title, who, text, extra=""):
    return f'<entry><id>http://arxiv.org/abs/{i}</id><title>{escape(title)}</title><summary>{escape(text)}</summary>' + "".join(f"<author><name>{escape(a)}</name></author>" for a in who) + f'<published>2025-03-04T10:00:00Z</published><updated>2025-05-06T10:00:00Z</updated>{extra}</entry>'
W = '<arxiv:comment>This paper has been withdrawn by the authors due to an error.</arxiv:comment>'
LIST = [entry("2503.00001v2", "Synthetic: a paired test for prompt changes", ["A. Example", "B. Sample"], "We compare prompts with a paired test on 180 synthetic cases."),
        entry("2503.00002v1", "Synthetic: blockchain scores for prompts", ["C. Invented"], "A blockchain idea without a test."),
        entry("2503.00003v3", "Synthetic: withdrawn result on seeds", ["D. Madeup"], "This paper has been withdrawn.", W),
        entry("2503.00004v1", "Synthetic: <b>markup</b> & long list of authors", [f"Author {n}" for n in range(1, 9)], "Line one. <script>alert(1)</script> Line two.")]
def feed(items, total):
    return ('<?xml version="1.0" encoding="UTF-8"?><feed xmlns="http://www.w3.org/2005/Atom" xmlns:arxiv="http://arxiv.org/schemas/atom" xmlns:opensearch="http://a9.com/-/spec/opensearch/1.1/">'
            f'<opensearch:totalResults>{total}</opensearch:totalResults>' + "".join(items) + "</feed>").encode()
async def fetch(url, transport=None):
    words = " ".join(parse_qs(urlsplit(url).query).get("search_query", []) + parse_qs(urlsplit(url).query).get("id_list", [])).lower()
    await asyncio.sleep(1)
    for code in arxiv.REASONS:
        if "fail" + code in words: raise arxiv.SourceError(code)
    return feed([], 0) if "nothinghere" in words else feed(LIST, 4211)
arxiv.fetch = fetch
if __name__ == "__main__": asyncio.run(main())
