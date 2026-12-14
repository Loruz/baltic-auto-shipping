# Questions for the broker

Prepared 2026-11-24, updated 2026-12-11 for plan v3 (customers bid themselves in BidManager). The previous version is in `review/BROKER-QUESTIONS.v2.5.md`. This list replaces `phase-0/broker-questions.md` (2026-11-21). It keeps every question from that file that is still unanswered, and adds:
- questions about customers bidding themselves through BidManager (section 3),
- questions raised by the screen designs.

**How to use it:**
- Each question says why it matters and which part of the build waits for it.
- **Default** is what we build if there's no answer. It can be changed later, but changing it after that part is built costs more.
- Please answer in writing, under **Answer**. A reply to this document is enough.
- IDs (A1, D2…) match the open items in `IMPLEMENTATION-PLAN.md` §10.

**Development doesn't wait for these answers.** The build uses the defaults listed in `IMPLEMENTATION-PLAN.md` §10 "Development defaults" and is adjusted as answers arrive. The answers are needed before launch.

**Most urgent:** section 1 (confirm the decisions), section 3 (BidManager), the rates (D4), and section 9 (legal).

---

## Demo accounts (local demo)

These accounts exist only on the developer's laptop, in a demo database with test data. Payments and the ID check are simulated, so nothing is charged and no real documents are needed. Open the site at `http://localhost:3000`.

| Role | Sign-in page | Email | Password | What you can try |
|---|---|---|---|---|
| Customer | `/lt/sign-in` | `demo.customer@demo.invalid` | `RFvCEjj_Jz-4OE-JVVqxxdH-` | Email and ID check done, Basic plan paid, $10,000 buying power. Browse lots, open the landed-cost calculator. |
| Admin (broker) | `/admin/sign-in` | `demo.admin@demo.invalid` | `C0FqKV_wCTzfkQUlP68w0-0I` | Deposits, plans, rate cards, data sync. The first sign-in asks to set up two-factor sign-in: scan the QR code with an authenticator app (Google Authenticator, Microsoft Authenticator…). |

These are demo-only passwords. Real accounts on the live site get their own.

---

## What changed on 2026-12-11

The bidding model has changed (plan v3, `IMPLEMENTATION-PLAN.md`). Your staff no longer place bids for customers. Instead:

1. The customer passes the ID check, fills in invoice details, accepts the bidding terms and pays a deposit.
2. The platform creates the customer's own **BidManager** account on your shared US Copart and IAAI accounts, with bid limits set from the deposit.
3. The customer bids **live** in the BidManager app. A button on each lot page opens that lot in BidManager.
4. The platform reads the customer's bids and won cars back from BidManager and shows them on the site.

The old questions on max bids, the cutoff, two customers on one car, seller approval, and AuctionGate (old sections 1 and 3, A1, D1, D2, D3, D8) are **closed**. The decisions below were made with the developer. Please confirm them or tell us what to change.

---

## 1. Decisions to confirm

| Topic | Decision |
|---|---|
| Deposit | 10% of the limit. Limits are in **USD**. The deposit is charged in **EUR** at the daily European Central Bank rate plus a 2% margin, fixed when the customer pays. |
| Plans | Presets of $5,000, $10,000 and $25,000 (2, 5 and 10 active lots), or a custom limit from $2,000 to $100,000 in $500 steps. Top-ups at any time. |
| Dealers | Any special terms (lower deposit %, higher maximum, more active lots) are set per customer in the admin panel. |
| Payment | Card or EUR bank transfer through Stripe. Your staff can also record a payment received some other way. |
| Won cars | A won car's price is subtracted from the customer's limit until you mark the car **settled** (car, fees, shipping and customs all paid). The deadline is the auction invoice's due date. You get an alert when it passes. |
| Refunds | No refund button. The customer contacts support. Staff refund from the admin panel, which first switches the customer off in BidManager. A refund is possible only when every won car is settled and there are no active bids. Refunds are paid in EUR. |
| Chargebacks | Handled by support by hand. Stripe emails you; staff can suspend the customer in one click. |
| Other auctions | A "request access" form. You agree terms and any fee with the customer, then staff assign the auction account in the admin panel. |
| Invoice details | Required before the first deposit: full name and address for a private person; company name, registration code, address and VAT number for a company. You issue invoices in your own software; the platform exports the details. |
| Canada | Not offered. US auctions only. |

Answer (confirm, or list changes):

---

## 2. Open questions on deposits and won cars

**2.1. Forfeit for an unpaid car.** When a customer doesn't pay for a won car, how much of the deposit do you keep: the whole deposit, the auction's actual penalty, or a fixed amount? Default: staff enter the amount, up to the whole deposit, and may suspend the customer.

Answer:

**2.2. Refund timing.** Is a refund paid back to the card or account the customer paid from? Is there a notice period, or a fee you keep? Default: back to the original payment method, no fee. Note that the refund is in EUR: it returns the EUR share of the deposit that was paid, whatever the rate is on the day.

Answer:

**2.3. When is a car "settled"?** Who on your side marks it, and at what moment (car paid to you, car delivered, all invoices paid)?

Answer:

**2.4. Stripe account.** Is there a Stripe account in the company's name? Who is its owner or admin? Please confirm that **bank transfers in EUR (SEPA)** can be turned on.

Answer:

**2.5. Your accountant.** Please ask your accountant to confirm the invoice fields above, and which export format they want (CSV is the default).

Answer:

---

## 3. BidManager (needed before Milestone 6)

**3.1. Your BidManager plan.** Does your BidManager plan include the API (the developer already has a key)? Is there a cost per customer?

Answer:

**3.2. Your auction accounts.** Which Copart and IAAI accounts in BidManager should every new customer be assigned to? Are any of them Canadian (those will be left out)?

Answer:

**3.3. Permission from BidManager.** BidManager's published terms restrict automated access. Please ask them to confirm **in writing** that creating customers and setting limits through their API, as described here, is allowed.

Answer:

**3.4. Permission from Copart and IAAI.** Please ask your Copart and IAAI representatives **in writing** whether customers may bid on your broker accounts through BidManager.

Answer:

**3.5. A trial.** Can we create one test customer on your BidManager account? We'd use it to check that limits are enforced during live bidding, that switching a customer off stops bidding, and how a won car affects the limits. Then we delete it. BidManager has no test environment that we know of.

Answer:

**3.6. Two customers on the same car.** When two customers on your shared account bid on the same lot in BidManager, what happens today? Does BidManager stop one of them? We don't control this any more, but your terms may need to explain it.

Answer:

---

## 4. Prices for the calculator (needed before Milestone 5)

**D4. Rates.** Please fill in the templates in `phase-0/rate-templates/`. Each file matches one table in the database, so it can be imported directly. Every row marked EXAMPLE should be replaced.

| File | What it holds |
|---|---|
| `auction_fee_bands.csv` | Copart and IAAI fees for **your** account type, by price band |
| `towing_rates.csv` | Towing from a yard (or a whole state) to a US export port |
| `ocean_rates.csv` | Shipping from a US port to Klaipėda, by vehicle type |
| `fixed_fees.csv` | Broker fee, customs agent, unloading, surcharges (EV/hybrid, oversized) |
| `tax_rates.csv` | Customs duty and import VAT, **confirmed with your customs agent** |
| `ports.csv` | The US ports you ship from |

Which rates are you still missing?

Answer:

**4.2. Real invoices.** Please send **at least 5 real past invoices covering both auctions**. We use them to check that the calculator reproduces the real totals.

Answer:

**4.3. Customs duty and VAT.** Please confirm with your customs agent:
- **Duty:** is it 0% for US-made cars with proof of origin, and 10% otherwise? What proof is needed?
- **Import VAT base:** is it the car + shipping value + duty + which local fees?

Answer:

**4.4. Export port.** Should the calculator always pick the cheapest port for the car's yard, or should customers choose? Are there ports you don't use?

Answer:

**4.5. Delivery time.** The pages say **30–50 days** from auction to Klaipėda. Is that realistic? Is it different per port?

Answer:

**4.6. Car arriving in Klaipėda.** Is the delivery point always Klaipėda port? Do you offer delivery further, for example to Vilnius or other countries? If so, is it in the first version?

Answer:

---

## 5. Notifications and staff (needed before Milestone 7)

**D5. Alerts.** Default: **email and Telegram** for new deposits, won cars, overdue cars, access requests and system problems. Which email addresses and which Telegram chat or group should receive them?

Answer:

**5.2. Support staff.** Who will handle refunds, access requests and marking cars settled, and how many people? Each person gets their own login with two-factor authentication.

Answer:

**5.3. Support hours.** Customers bid live in BidManager during US auction hours (roughly 16:00–02:00 Lithuanian time). Is anyone reachable then, or at weekends, if a customer has a problem with their account?

Answer:

---

## 6. Customers and sign-up (needed before Milestones 1–2)

**D9. Languages.** Default: Lithuanian and English. Are RU, PL, LV or UA needed at launch?

Answer:

**D11. Phone verification.** Default: an ID check (Ondato) is required before a customer can buy a plan. The phone number is collected but **not** verified by SMS. VINAS doesn't verify phone numbers either. OK?

Answer:

**6.3. Which countries.** Can customers outside Lithuania sign up (Latvia, Estonia, Poland…)? Do they need different taxes or delivery?

Answer:

---

## 7. Website content and branding (needed before launch)

**7.1. Contact details for the site:** phone number, support email, address, opening hours, and messenger links (Telegram, WhatsApp, Viber).

Answer:

**7.2. IAA partner badge.** The design shows the "IAA Market Alliance" logo with "Official IAA Market Alliance partner in Lithuania". Please confirm:
- that IAA allows its logo to be used this way, and any rules it has for that
- the link to the press release or announcement we should point to

Answer:

**7.3. Copart.** Are you a Copart Registered Broker? If yes and you have written confirmation, we can show a badge like the IAA one. If not, the site says only "Copart and IAAI are trademarks of their owners".

Answer:

**7.4. Logo files.** We took the logo from shipbaltic.com. Do you have the original files (SVG, and a white version for dark backgrounds) and any brand guidelines?

Answer:

**7.5. Who writes the texts?** Do you want to approve or write the FAQ answers, "How it works" and the plan descriptions? We've written drafts that follow the plan.

Answer:

---

## 8. Lot data and photos

**8.1. Data licence risk.** Lot data and photos come from apibara, which is not affiliated with Copart or IAAI. Showing them publicly and keeping an archive of sold cars could put your auction accounts at risk. **Please confirm in writing that you accept this risk**, or tell us to show less (for example, only to signed-in customers).

Answer:

**8.2. Broker checks.** Do you want to mark lots you've reviewed ("checked by broker"), or hide some lots (for example, cars that can't be exported)? Default: both are possible in the admin panel, and nothing is required.

Answer:

---

## 9. Legal

**9.1. Terms of service and privacy policy.** Who writes them, you or your lawyer? The bidding rules, deposit, refund and forfeit wording must match the platform exactly. VINAS's help pages and terms contradict each other, and that's what we want to avoid.

Answer:

**9.2. Which company.** Which legal entity runs the platform and takes the deposits? Please send its name, registration number, VAT number and address for invoices and the site footer. The footer currently says "Baltic Auto Shipping, Inc."

Answer:

**9.3. Customer contract.** Does a customer sign anything today before bidding through you, such as a mandate or agency agreement? Should the platform show it and record that they accepted it?

Answer:

