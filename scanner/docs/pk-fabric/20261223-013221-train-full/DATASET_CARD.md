# Pakistani shop fabric-type dataset

Fabric-type labels (khaddar, lawn, karandi, cambric ...) from Pakistani clothing shops'
public product listings, with 224 px weave close-ups cut from the shirt in each photo.
Collected for an academic project only. The photos stay private and are not
redistributed; crops.csv keeps every crop's product page and image address.

## How it was made

- Label: the fabric the listing names for the shirt ("Shirt: Printed Khaddar"), else
  its title, else a description that names exactly one fabric. Tags are not used.
- Crops: a clothes-parsing model (segformer_b2_clothes) marks the shirt, or the legs for
  trousers; windows at least 95% on it with visible texture are kept, up to 3 per photo.
  Flat lays count only when every piece is the labelled fabric.
- Split by product, 70/15/15: no product's photos are on both sides.
- Classes need at least the run's minimum products with crops; dropped: {'boski': 25, 'cottel': 6, 'dhanak': 2}.
- Labels come from shop text and were not checked by hand.

## Crops per class

| Fabric | Products | Train | Val | Test |
|---|---:|---:|---:|---:|
| cambric | 657 | 3279 | 573 | 616 |
| chiffon | 692 | 3028 | 671 | 703 |
| cotton | 656 | 2803 | 691 | 720 |
| crepe | 104 | 437 | 91 | 101 |
| denim | 623 | 2171 | 491 | 537 |
| dobby | 639 | 3069 | 669 | 708 |
| fleece | 268 | 1174 | 221 | 228 |
| georgette | 82 | 363 | 77 | 88 |
| jacquard | 681 | 3120 | 708 | 712 |
| jersey | 601 | 1908 | 377 | 481 |
| karandi | 638 | 3246 | 581 | 582 |
| khaddar | 632 | 2977 | 452 | 624 |
| lawn | 650 | 3123 | 614 | 584 |
| linen | 676 | 2767 | 559 | 574 |
| marina | 76 | 324 | 120 | 49 |
| net | 571 | 2896 | 601 | 521 |
| organza | 650 | 3436 | 739 | 787 |
| satin | 331 | 1260 | 374 | 271 |
| silk | 685 | 3332 | 767 | 660 |
| slub | 520 | 2210 | 470 | 403 |
| velvet | 522 | 2544 | 497 | 502 |
| viscose | 641 | 2703 | 599 | 585 |
| wash_and_wear | 358 | 1650 | 368 | 347 |
| wool | 398 | 1866 | 464 | 435 |

## Sources

| Shop | Photos | Crops |
|---|---:|---:|
| almirah.com.pk | 5527 | 10838 |
| chinyere.pk | 1891 | 2393 |
| gulaal.pk | 828 | 1255 |
| hussainrehar.com | 2465 | 3518 |
| motifz.com.pk | 4649 | 6771 |
| nishatlinen.com | 3372 | 4556 |
| pk.ethnc.com | 2072 | 1666 |
| rangrasiya.com.pk | 2040 | 2779 |
| sokamal.com | 4322 | 5516 |
| thecambridgeshop.com | 4247 | 6179 |
| www.beechtree.pk | 1488 | 1486 |
| www.bonanzasatrangi.com | 6397 | 8652 |
| www.edenrobe.com | 10313 | 13996 |
| www.gulahmedshop.com | 7351 | 9482 |
| www.krosskulture.com | 173 | 191 |

## Shops checked on 2026-12-20

Used only where robots.txt allows product pages and the terms don't forbid it.

- Used: www.gulahmedshop.com (robots allows products; terms page covers exchanges only)
- Used: nishatlinen.com (robots allows products; terms have no copying or scraping clause)
- Used: www.bonanzasatrangi.com (robots allows products; terms have no copying or scraping clause)
- Used: www.mariab.pk (robots allows products; terms have no copying or scraping clause)
- Used: www.beechtree.pk (robots allows products; terms page has no such clause)
- Used: www.edenrobe.com (robots allows products; terms have no copying or scraping clause)
- Used: sokamal.com (robots allows products; terms page has no copying or scraping clause)
- Used: motifz.com.pk (robots allows products; terms page holds only a payment note)
- Used: pk.ethnc.com (robots allows products; terms state copyright, no scraping clause)
- Used: hussainrehar.com (robots allows products; terms page holds only a delivery note)
- Used: rangrasiya.com.pk (robots allows products; terms page has no copying or scraping clause)
- Used: almirah.com.pk (robots allows products; terms state copyright, no scraping clause)
- Used: gulaal.pk (robots allows products; terms are one paragraph, no such clause)
- Used: chinyere.pk (robots allows products; terms cover orders and returns only)
- Used: www.krosskulture.com (robots allows products; terms cover cancellations and returns only)
- Used: thecambridgeshop.com (robots allows products; terms have no copying or scraping clause)
- Not used yet: www.khaadi.com (Salesforce shop: robots allows product pages, no terms page found)
- Not used yet: pk.sapphireonline.pk (Salesforce shop: robots allows product pages, no terms page found)
- Not used yet: saya.pk (terms page is a privacy policy; the terms of use it names weren't found)
- Not used yet: www.image1993.com (pages could not be read)
- Not used yet: kayseria.com (no terms page found; product feed empty)
- Not used yet: charizma.pk (domain not confirmed; robots.txt unreachable)
- Not used yet: warda.com.pk (domain not confirmed; robots.txt unreachable)
- Not used yet: aghanoor.com (robots.txt unreachable)
- Not used yet: www.bareeze.com (not Shopify; no terms page found)
- Not used yet: ittehadtextiles.com (product feed refused; no terms page)
- Not used yet: www.shahnameh.pk (product feed empty; terms page unreadable)
- Not used yet: hemstitch.pk (robots rules block the reader)
- Not used yet: mushq.com (terms ban 'harvesting': read as covering collection, so not used)
- Skipped: www.junaidjamshed.com (terms: may not modify or copy the materials)
- Skipped: www.sanasafinaz.com (terms: you may not download content from this website)
- Skipped: www.limelight.pk (terms: not to reproduce, duplicate or copy without written permission)
- Skipped: www.alkaramstudio.com (disclaimer: any unauthorised copy is strictly prohibited)
- Skipped: zellbury.com (terms 12: not to spider, crawl or scrape)
- Skipped: www.generation.com.pk (terms 12: not to spider, crawl or scrape)
- Skipped: www.crossstitch.pk (terms: may not copy, publish or create derivative works)
- Skipped: zeenwoman.com (terms 12: not to spider, crawl or scrape)
- Skipped: mausummery.com (terms 12: not to spider, crawl or scrape)
- Skipped: jazmin.pk (terms 12: not to spider, crawl or scrape)
- Skipped: nureh.pk (terms: shall not duplicate or download the material)
- Skipped: baroque.pk (terms 12: not to spider, crawl or scrape)
- Skipped: alzohaibstore.com (terms 12: not to spider, crawl or scrape)
- Skipped: lakhanyonline.com (terms: may not copy or use any content without consent)
- Skipped: asimjofa.com (terms: not permitted to copy, modify or publish)
- Skipped: lulusar.com (terms 12: not to spider, crawl or scrape)
- Skipped: elan.pk (terms 12: not to spider, crawl or scrape)
- Skipped: maryumnmaria.com (terms: you may not download content from this website)
- Skipped: amiradnan.com (terms: may not modify or copy the materials)
- Skipped: diners.com.pk (terms 12: not to spider, crawl or scrape)
- Skipped: uniworthshop.com (terms: no part may be reproduced or stored elsewhere)
- Skipped: royaltag.com.pk (terms 12: not to spider, crawl or scrape)
