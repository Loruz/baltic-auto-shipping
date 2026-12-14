# @bas/customers

Onboarding before the first deposit (plan §4.2): invoice details (C8) with the VIES VAT check, the
bidding terms, and the checklist that decides whether a customer may pay a deposit.

The VAT check sits behind `VatChecker`, switched by `VIES_PROVIDER` (`vies` in production, `fake`
locally: numbers ending in an even digit are valid).
