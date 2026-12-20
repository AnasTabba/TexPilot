"""Which Pakistani clothing shops the fabric-type collector may read, and why.

Checked on 16 Dec 2026, and 36 more shops on 20 Dec 2026: each shop's robots.txt, its product feed
and its published terms. A shop is used
only when robots.txt allows product pages for every agent and the terms say nothing against
automated collection or copying. The collector still reads robots.txt live and obeys it.
"""

from __future__ import annotations

CHECKED = "2026-12-20"

#: Shopify shops whose robots.txt allows /products/ and whose terms don't forbid collection.
USABLE: dict[str, str] = {
    "www.gulahmedshop.com": "robots allows products; terms page covers exchanges only",
    "nishatlinen.com": "robots allows products; terms have no copying or scraping clause",
    "www.bonanzasatrangi.com": "robots allows products; terms have no copying or scraping clause",
    "www.mariab.pk": "robots allows products; terms have no copying or scraping clause",
    "www.beechtree.pk": "robots allows products; terms page has no such clause",
    "www.edenrobe.com": "robots allows products; terms have no copying or scraping clause",
    # Added 20 Dec 2026.
    "sokamal.com": "robots allows products; terms page has no copying or scraping clause",
    "motifz.com.pk": "robots allows products; terms page holds only a payment note",
    "pk.ethnc.com": "robots allows products; terms state copyright, no scraping clause",
    "hussainrehar.com": "robots allows products; terms page holds only a delivery note",
    "rangrasiya.com.pk": "robots allows products; terms page has no copying or scraping clause",
    "almirah.com.pk": "robots allows products; terms state copyright, no scraping clause",
    "gulaal.pk": "robots allows products; terms are one paragraph, no such clause",
    "chinyere.pk": "robots allows products; terms cover orders and returns only",
    "www.krosskulture.com": "robots allows products; terms cover cancellations and returns only",
    "thecambridgeshop.com": "robots allows products; terms have no copying or scraping clause",
}

#: Not used yet: no terms found, pages unreadable, not Shopify, or a borderline clause.
DEFERRED: dict[str, str] = {
    "www.khaadi.com": "Salesforce shop: robots allows product pages, no terms page found",
    "pk.sapphireonline.pk": "Salesforce shop: robots allows product pages, no terms page found",
    "saya.pk": "terms page is a privacy policy; the terms of use it names weren't found",
    "www.image1993.com": "pages could not be read",
    "kayseria.com": "no terms page found; product feed empty",
    "charizma.pk": "domain not confirmed; robots.txt unreachable",
    "warda.com.pk": "domain not confirmed; robots.txt unreachable",
    "aghanoor.com": "robots.txt unreachable",
    "www.bareeze.com": "not Shopify; no terms page found",
    "ittehadtextiles.com": "product feed refused; no terms page",
    "www.shahnameh.pk": "product feed empty; terms page unreadable",
    "hemstitch.pk": "robots rules block the reader",
    "mushq.com": "terms ban 'harvesting': read as covering collection, so not used",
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
    "zeenwoman.com": "terms 12: not to spider, crawl or scrape",
    "mausummery.com": "terms 12: not to spider, crawl or scrape",
    "jazmin.pk": "terms 12: not to spider, crawl or scrape",
    "nureh.pk": "terms: shall not duplicate or download the material",
    "baroque.pk": "terms 12: not to spider, crawl or scrape",
    "alzohaibstore.com": "terms 12: not to spider, crawl or scrape",
    "lakhanyonline.com": "terms: may not copy or use any content without consent",
    "asimjofa.com": "terms: not permitted to copy, modify or publish",
    "lulusar.com": "terms 12: not to spider, crawl or scrape",
    "elan.pk": "terms 12: not to spider, crawl or scrape",
    "maryumnmaria.com": "terms: you may not download content from this website",
    "amiradnan.com": "terms: may not modify or copy the materials",
    "diners.com.pk": "terms 12: not to spider, crawl or scrape",
    "uniworthshop.com": "terms: no part may be reproduced or stored elsewhere",
    "royaltag.com.pk": "terms 12: not to spider, crawl or scrape",
}
