"""Which Pakistani clothing shops the fabric-type collector may read, and why.

Checked by hand on 16 Dec 2026: each shop's robots.txt and its published terms. A shop is used
only when robots.txt allows product pages for every agent and the terms say nothing against
automated collection or copying. The collector still reads robots.txt live and obeys it.
"""

from __future__ import annotations

CHECKED = "2026-12-16"

#: Shopify shops whose robots.txt allows /products/ and whose terms don't forbid collection.
USABLE: dict[str, str] = {
    "www.gulahmedshop.com": "robots allows products; terms page covers exchanges only",
    "nishatlinen.com": "robots allows products; terms have no copying or scraping clause",
    "www.bonanzasatrangi.com": "robots allows products; terms have no copying or scraping clause",
    "www.mariab.pk": "robots allows products; terms have no copying or scraping clause",
    "www.beechtree.pk": "robots allows products; terms page has no such clause",
    "www.edenrobe.com": "robots allows products; terms have no copying or scraping clause",
}

#: Allowed by robots.txt but not Shopify, so this collector can't read them yet.
DEFERRED: dict[str, str] = {
    "www.khaadi.com": "Salesforce shop: robots allows product pages, no terms page found",
    "pk.sapphireonline.pk": "Salesforce shop: robots allows product pages, no terms page found",
}

#: Not used: their terms forbid copying, downloading or scraping.
SKIPPED: dict[str, str] = {
    "www.junaidjamshed.com": "terms: may not modify or copy the materials",
    "www.sanasafinaz.com": "terms: you may not download content from this website",
    "www.limelight.pk": "terms: not to reproduce, duplicate or copy without written permission",
    "www.alkaramstudio.com": "disclaimer: any unauthorised copy is strictly prohibited",
    "zellbury.com": "terms 12: not to spider, crawl or scrape",
    "www.generation.com.pk": "terms 12: not to spider, crawl or scrape",
    "www.crossstitch.pk": "terms: may not copy, publish or create derivative works",
}
