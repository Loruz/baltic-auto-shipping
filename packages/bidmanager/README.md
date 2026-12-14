# @bas/bidmanager

BidManager integration (plan §4.4): customers bid live in BidManager on the broker's shared US
Copart and IAAI accounts. This package will hold the `BiddingProvider` interface, the BidManager and
fake adapters, the job that pushes each customer's wanted state (on/off and limits), the polling of
bids and invoices, won cars and the deep links (M6–M7). API notes: `docs/phase-0/bidmanager-api.md`.
