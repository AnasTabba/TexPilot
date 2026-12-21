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
- Classes need at least the run's minimum products with crops; dropped: {'cottel': 1, 'crepe': 2, 'boski': 1, 'georgette': 1}.
- Labels come from shop text and were not checked by hand.

## Crops per class

| Fabric | Products | Train | Val | Test |
|---|---:|---:|---:|---:|
| cambric | 35 | 62 | 7 | 7 |
| chiffon | 21 | 22 | 9 | 9 |
| cotton | 50 | 75 | 14 | 19 |
| denim | 12 | 18 | 5 | 2 |
| dobby | 34 | 52 | 8 | 6 |
| fleece | 5 | 9 | 1 | 3 |
| jacquard | 46 | 78 | 15 | 12 |
| jersey | 11 | 20 | 4 | 2 |
| karandi | 22 | 33 | 14 | 3 |
| khaddar | 49 | 55 | 17 | 27 |
| lawn | 53 | 73 | 25 | 15 |
| linen | 25 | 33 | 0 | 12 |
| marina | 4 | 7 | 0 | 3 |
| net | 10 | 14 | 0 | 3 |
| organza | 27 | 41 | 12 | 3 |
| satin | 7 | 7 | 2 | 3 |
| silk | 36 | 58 | 10 | 9 |
| slub | 10 | 10 | 6 | 5 |
| velvet | 17 | 30 | 7 | 1 |
| viscose | 27 | 45 | 6 | 7 |
| wash_and_wear | 8 | 15 | 0 | 0 |
| wool | 10 | 14 | 4 | 1 |

## Sources

| Shop | Photos | Crops |
|---|---:|---:|
| almirah.com.pk | 62 | 115 |
| chinyere.pk | 33 | 50 |
| gulaal.pk | 11 | 10 |
| hussainrehar.com | 45 | 60 |
| motifz.com.pk | 58 | 83 |
| nishatlinen.com | 54 | 66 |
| pk.ethnc.com | 30 | 18 |
| rangrasiya.com.pk | 44 | 63 |
| sokamal.com | 47 | 53 |
| thecambridgeshop.com | 60 | 81 |
| www.beechtree.pk | 31 | 27 |
| www.bonanzasatrangi.com | 100 | 157 |
| www.edenrobe.com | 109 | 168 |
| www.gulahmedshop.com | 113 | 132 |
| www.krosskulture.com | 3 | 6 |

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
