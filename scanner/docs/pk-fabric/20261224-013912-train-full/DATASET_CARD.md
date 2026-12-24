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
| cambric | 659 | 3233 | 672 | 599 |
| chiffon | 692 | 3028 | 676 | 692 |
| cotton | 667 | 2830 | 763 | 732 |
| crepe | 104 | 437 | 91 | 101 |
| denim | 621 | 2171 | 491 | 532 |
| dobby | 638 | 3059 | 669 | 708 |
| fleece | 268 | 1174 | 221 | 228 |
| georgette | 82 | 363 | 77 | 88 |
| jacquard | 695 | 3125 | 735 | 690 |
| jersey | 601 | 1908 | 377 | 481 |
| karandi | 638 | 3256 | 581 | 578 |
| khaddar | 632 | 2990 | 452 | 611 |
| lawn | 659 | 2982 | 544 | 591 |
| linen | 677 | 2759 | 569 | 579 |
| marina | 76 | 324 | 120 | 49 |
| net | 571 | 2896 | 601 | 521 |
| organza | 650 | 3436 | 739 | 787 |
| satin | 331 | 1260 | 374 | 271 |
| silk | 684 | 3337 | 768 | 660 |
| slub | 524 | 2220 | 470 | 411 |
| velvet | 529 | 2559 | 502 | 511 |
| viscose | 641 | 2702 | 599 | 585 |
| wash_and_wear | 364 | 1681 | 368 | 362 |
| wool | 398 | 1866 | 464 | 435 |

## Sources

| Shop | Photos | Crops |
|---|---:|---:|
| almirah.com.pk | 5701 | 11154 |
| chinyere.pk | 1803 | 2282 |
| gulaal.pk | 823 | 1252 |
| hussainrehar.com | 2415 | 3429 |
| motifz.com.pk | 4559 | 6565 |
| nishatlinen.com | 3372 | 4553 |
| pk.ethnc.com | 2074 | 1643 |
| rangrasiya.com.pk | 1893 | 2569 |
| sokamal.com | 4447 | 5567 |
| thecambridgeshop.com | 3941 | 5697 |
| www.beechtree.pk | 1410 | 1395 |
| www.bonanzasatrangi.com | 6423 | 8679 |
| www.edenrobe.com | 10932 | 14922 |
| www.gulahmedshop.com | 7273 | 9423 |
| www.krosskulture.com | 168 | 191 |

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
