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
- Classes need at least the run's minimum products with crops; dropped: {'boski': 26, 'dhanak': 3, 'cottel': 6}.
- Labels come from shop text and were not checked by hand.

## Crops per class

| Fabric | Products | Train | Val | Test |
|---|---:|---:|---:|---:|
| cambric | 670 | 3089 | 670 | 678 |
| chiffon | 692 | 3037 | 676 | 690 |
| cotton | 698 | 2830 | 699 | 667 |
| crepe | 105 | 443 | 91 | 101 |
| denim | 614 | 2149 | 479 | 531 |
| dobby | 637 | 3072 | 664 | 698 |
| fleece | 290 | 1281 | 228 | 252 |
| georgette | 82 | 363 | 77 | 88 |
| jacquard | 694 | 3127 | 731 | 690 |
| jersey | 606 | 1928 | 385 | 481 |
| karandi | 637 | 3249 | 590 | 587 |
| khaddar | 686 | 2965 | 567 | 657 |
| lawn | 670 | 3056 | 619 | 570 |
| linen | 675 | 2741 | 560 | 587 |
| marina | 76 | 324 | 120 | 49 |
| net | 575 | 2916 | 601 | 528 |
| organza | 650 | 3442 | 731 | 795 |
| satin | 332 | 1273 | 374 | 271 |
| silk | 683 | 3346 | 768 | 648 |
| slub | 526 | 2231 | 470 | 411 |
| velvet | 546 | 2628 | 509 | 553 |
| viscose | 640 | 2675 | 598 | 598 |
| wash_and_wear | 381 | 1751 | 389 | 390 |
| wool | 400 | 1873 | 472 | 435 |

## Sources

| Shop | Photos | Crops |
|---|---:|---:|
| almirah.com.pk | 5861 | 11508 |
| chinyere.pk | 1713 | 2171 |
| gulaal.pk | 813 | 1244 |
| hussainrehar.com | 2346 | 3321 |
| motifz.com.pk | 4196 | 6048 |
| nishatlinen.com | 3278 | 4412 |
| pk.ethnc.com | 2123 | 1662 |
| rangrasiya.com.pk | 1801 | 2442 |
| sokamal.com | 4430 | 5535 |
| thecambridgeshop.com | 3662 | 5239 |
| www.beechtree.pk | 1300 | 1289 |
| www.bonanzasatrangi.com | 6093 | 8273 |
| www.edenrobe.com | 12463 | 16966 |
| www.gulahmedshop.com | 7365 | 9518 |
| www.krosskulture.com | 163 | 184 |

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
