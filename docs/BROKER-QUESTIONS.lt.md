# Klausimai brokeriui

Parengta 2026-11-24, atnaujinta 2026-12-11 pagal plano 3 versiją (klientai stato patys per BidManager). Ankstesnė versija – `review/BROKER-QUESTIONS.lt.v2.5.md`. Šis sąrašas pakeičia `phase-0/broker-questions.md` (2026-11-21). Jame palikti visi to failo klausimai, į kuriuos dar neatsakyta, ir pridėta:

- klausimų apie tai, kaip klientai stato patys per BidManager (3 skyrius),
- klausimų, kurie iškilo kuriant ekranų dizainą.

**Kaip naudotis:**

- Prie kiekvieno klausimo parašyta, kodėl jis svarbus ir kuri kūrimo dalis laukia atsakymo.
- **Numatyta** – tai, ką sukursime, jei atsakymo nebus. Vėliau tai galima pakeisti, bet pakeisti jau sukūrus tą dalį kainuoja daugiau.
- Prašome atsakyti raštu, po žodžiu **Atsakymas**. Užtenka atsakyti į šį dokumentą.
- Žymenys (A1, D2…) atitinka atvirus klausimus `IMPLEMENTATION-PLAN.md` §10 skyriuje.

**Kūrimas nelaukia šių atsakymų.** Kol atsakymų nėra, naudojamos numatytosios reikšmės iš `IMPLEMENTATION-PLAN.md` §10 „Development defaults“, o gavus atsakymus viskas pataisoma. Atsakymų reikia iki paleidimo.

**Skubiausi:** 1 skyrius (patvirtinti sprendimus), 3 skyrius (BidManager), įkainiai (D4) ir 9 skyrius (teisiniai klausimai).

---

## Demonstracinės paskyros (vietinė demonstracija)

Šios paskyros yra tik kūrėjo kompiuteryje, demonstracinėje duomenų bazėje su bandomaisiais duomenimis. Mokėjimai ir tapatybės patikra imituojami, todėl niekas nenuskaičiuojama ir tikrų dokumentų nereikia. Svetainę atidarykite adresu `http://localhost:3000`.

| Vaidmuo                     | Prisijungimo puslapis | El. paštas                   | Slaptažodis                | Ką galima išbandyti                                                                                                                                                                                                                    |
| --------------------------- | --------------------- | ---------------------------- | -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Klientas                    | `/lt/sign-in`         | `demo.customer@demo.invalid` | `RFvCEjj_Jz-4OE-JVVqxxdH-` | El. paštas ir tapatybė patvirtinti, apmokėtas Basic planas, 10 000 $ pirkimo galia. Naršykite lotus, atidarykite galutinės kainos skaičiuoklę.                                                                                         |
| Administratorius (brokeris) | `/admin/sign-in`      | `demo.admin@demo.invalid`    | `C0FqKV_wCTzfkQUlP68w0-0I` | Užstatai, planai, įkainių kortelės, duomenų sinchronizavimas. Pirmą kartą prisijungus reikės nustatyti dviejų veiksnių prisijungimą: nuskenuokite QR kodą autentifikavimo programėle (Google Authenticator, Microsoft Authenticator…). |

Tai tik demonstraciniai slaptažodžiai. Tikroje svetainėje paskyros gaus savo slaptažodžius.

---

## Kas pasikeitė 2026-12-11

Pasikeitė statymų modelis (plano 3 versija, `IMPLEMENTATION-PLAN.md`). Jūsų darbuotojai nebestato už klientus. Vietoj to:

1. Klientas praeina tapatybės patikrą, užpildo sąskaitos duomenis, sutinka su statymų sąlygomis ir sumoka užstatą.
2. Platforma sukuria klientui jo paties **BidManager** paskyrą jūsų bendrose JAV Copart ir IAAI paskyrose ir nustato statymų limitus pagal užstatą.
3. Klientas stato **gyvai** BidManager programėlėje. Mygtukas kiekvieno loto puslapyje atidaro tą lotą BidManager.
4. Platforma iš BidManager parsisiunčia kliento statymus ir laimėtus automobilius ir rodo juos svetainėje.

Ankstesni klausimai apie maksimalius statymus, statymų pabaigą, du klientus ant vieno automobilio, pardavėjo patvirtinimą ir AuctionGate (buvę 1 ir 3 skyriai, A1, D1, D2, D3, D8) **uždaryti**. Jūsų atsakymas į A1 („100$ mažiausia suma“) išsaugotas `review/BROKER-QUESTIONS.lt.v2.5.md`, bet naujame modelyje jo nebereikia. Toliau pateikti sprendimai priimti kartu su kūrėju. Prašome juos patvirtinti arba parašyti, ką pakeisti.

---

## 1. Sprendimai, kuriuos reikia patvirtinti

| Tema | Sprendimas |
|---|---|
| Užstatas | 10 % limito. Limitai – **USD**. Užstatas imamas **EUR** pagal tos dienos Europos centrinio banko kursą plius 2 % maržą; kursas užfiksuojamas, kai klientas moka. |
| Planai | Iš anksto nustatyti 5 000 $, 10 000 $ ir 25 000 $ (2, 5 ir 10 aktyvių lotų) arba savo limitas nuo 2 000 $ iki 100 000 $, kas 500 $. Papildyti galima bet kada. |
| Prekiautojai | Ypatingos sąlygos (mažesnis užstato procentas, didesnis maksimalus limitas, daugiau aktyvių lotų) nustatomos konkrečiam klientui administravimo skydelyje. |
| Mokėjimas | Kortele arba EUR banko pavedimu per Stripe. Darbuotojai taip pat gali įrašyti kitu būdu gautą mokėjimą. |
| Laimėti automobiliai | Laimėto automobilio kaina atimama iš kliento limito, kol pažymite automobilį **atsiskaitytu** (sumokėta už automobilį, mokesčius, pervežimą ir muitą). Terminas – aukciono sąskaitos apmokėjimo data. Jam praėjus gaunate įspėjimą. |
| Grąžinimai | Grąžinimo mygtuko nėra. Klientas kreipiasi į pagalbos tarnybą. Darbuotojai grąžina pinigus administravimo skydelyje, kuris pirmiausia išjungia klientą BidManager. Grąžinti galima tik tada, kai visi laimėti automobiliai atsiskaityti ir nėra aktyvių statymų. Grąžinama EUR. |
| Mokėjimų ginčai (chargeback) | Juos rankiniu būdu tvarko pagalbos tarnyba. Stripe jums atsiunčia el. laišką; darbuotojai vienu paspaudimu gali sustabdyti klientą. |
| Kiti aukcionai | Forma „prašyti prieigos“. Sąlygas ir mokestį su klientu sutariate patys, tada darbuotojai administravimo skydelyje priskiria aukciono paskyrą. |
| Sąskaitos duomenys | Privalomi prieš pirmą užstatą: fiziniam asmeniui – vardas, pavardė ir pilnas adresas; įmonei – pavadinimas, įmonės kodas, adresas ir PVM kodas. Sąskaitas išrašote savo programa; platforma duomenis eksportuoja. |
| Kanada | Nesiūloma. Tik JAV aukcionai. |

Atsakymas (patvirtinkite arba surašykite pakeitimus):

---

## 2. Atviri klausimai apie užstatus ir laimėtus automobilius

**2.1. Netesybos už neapmokėtą automobilį.** Kai klientas nesumoka už laimėtą automobilį, kiek užstato pasiliekate: visą užstatą, faktinę aukciono baudą ar fiksuotą sumą? Numatyta: darbuotojai įveda sumą (iki viso užstato) ir gali sustabdyti klientą.

Atsakymas:

**2.2. Grąžinimo terminai.** Ar pinigai grąžinami į tą pačią kortelę ar sąskaitą, iš kurios mokėta? Ar yra įspėjimo terminas ar jūsų pasiliekamas mokestis? Numatyta: į pradinį mokėjimo būdą, be mokesčio. Grąžinama EUR: grąžinama sumokėta užstato dalis eurais, nepriklausomai nuo tos dienos kurso.

Atsakymas:

**2.3. Kada automobilis „atsiskaitytas“?** Kas jūsų pusėje tai pažymi ir kuriuo metu (sumokėta jums už automobilį, automobilis pristatytas, apmokėtos visos sąskaitos)?

Atsakymas:

**2.4. Stripe paskyra.** Ar yra Stripe paskyra įmonės vardu? Kas jos savininkas ar administratorius? Prašome patvirtinti, kad galima įjungti **banko pavedimus EUR (SEPA)**.

Atsakymas:

**2.5. Jūsų buhalteris.** Prašome paklausti buhalterio, ar tinka aukščiau išvardyti sąskaitos duomenys ir kokiu formatu juos eksportuoti (numatyta – CSV).

Atsakymas:

---

## 3. BidManager (reikia iki 6 etapo)

**3.1. Jūsų BidManager planas.** Ar jūsų BidManager plane yra API (kūrėjas jau turi raktą)? Ar mokama už kiekvieną klientą?

Atsakymas:

**3.2. Jūsų aukcionų paskyros.** Kurioms BidManager Copart ir IAAI paskyroms turi būti priskirtas kiekvienas naujas klientas? Ar kuri nors iš jų kanadietiška (tokios nebus naudojamos)?

Atsakymas:

**3.3. BidManager leidimas.** BidManager paskelbtos sąlygos riboja automatizuotą prieigą. Prašome jų **raštu** patvirtinti, kad klientų kūrimas ir limitų nustatymas per jų API, kaip aprašyta čia, leidžiamas.

Atsakymas:

**3.4. Copart ir IAAI leidimas.** Prašome **raštu** paklausti savo Copart ir IAAI atstovų, ar klientai gali statyti jūsų brokerio paskyrose per BidManager.

Atsakymas:

**3.5. Bandymas.** Ar galime sukurti vieną bandomąjį klientą jūsų BidManager paskyroje? Juo patikrintume, ar limitai veikia gyvų statymų metu, ar išjungtas klientas nebegali statyti ir kaip laimėtas automobilis paveikia limitus. Po to jį ištrintume. Kiek žinome, BidManager neturi bandomosios aplinkos.

Atsakymas:

**3.6. Du klientai ant to paties automobilio.** Kas šiandien nutinka, kai du klientai jūsų bendroje paskyroje BidManager stato už tą patį lotą? Ar BidManager vieną iš jų sustabdo? To nebekontroliuojame, bet jūsų sąlygose gali reikėti tai paaiškinti.

Atsakymas:

---

## 4. Kainos skaičiuoklei (reikia iki 5 etapo)

**D4. Įkainiai.** Prašome užpildyti šablonus kataloge `phase-0/rate-templates/`. Kiekvienas failas atitinka vieną duomenų bazės lentelę, todėl jį galima importuoti tiesiogiai. Visas eilutes, pažymėtas EXAMPLE, reikia pakeisti.

| Failas                  | Ką jame rasti                                                                                              |
| ----------------------- | ---------------------------------------------------------------------------------------------------------- |
| `auction_fee_bands.csv` | Copart ir IAAI mokesčiai **jūsų** paskyros tipui, pagal kainų intervalus                                   |
| `towing_rates.csv`      | Tempimas iš aikštelės (arba visos valstijos) iki JAV eksporto uosto                                        |
| `ocean_rates.csv`       | Gabenimas jūra iš JAV uosto į Klaipėdą, pagal transporto priemonės tipą                                    |
| `fixed_fees.csv`        | Brokerio mokestis, muitinės agentas, iškrovimas, priemokos (elektromobiliai ir hibridai, didelių gabaritų) |
| `tax_rates.csv`         | Muitas ir importo PVM, **patvirtinti su jūsų muitinės agentu**                                             |
| `ports.csv`             | JAV uostai, iš kurių gabenate                                                                              |

Kurių įkainių jums dar trūksta?

Atsakymas:

**4.2. Tikros sąskaitos.** Prašome atsiųsti **bent 5 tikras ankstesnes sąskaitas iš abiejų aukcionų**. Jomis patikrinsime, ar skaičiuoklė atkartoja tikras sumas.

Atsakymas:

**4.3. Muitas ir PVM.** Prašome pasitikslinti su savo muitinės agentu:

- **Muitas:** ar jis 0 % JAV pagamintiems automobiliams su kilmės įrodymu ir 10 % kitais atvejais? Koks įrodymas reikalingas?
- **Importo PVM bazė:** ar ją sudaro automobilis, gabenimo vertė, muitas ir kurie vietiniai mokesčiai?

Atsakymas:

**4.4. Eksporto uostas.** Ar skaičiuoklė visada turėtų rinktis pigiausią uostą automobilio aikštelei, ar klientai turėtų rinktis patys? Ar yra uostų, kurių nenaudojate?

Atsakymas:

**4.5. Pristatymo laikas.** Puslapiuose rašoma **30–50 dienų** nuo aukciono iki Klaipėdos. Ar tai realu? Ar skiriasi pagal uostą?

Atsakymas:

**4.6. Automobilio atvykimas į Klaipėdą.** Ar pristatymo vieta visada Klaipėdos uostas? Ar siūlote pristatymą toliau, pvz., į Vilnių ar kitas šalis? Jei taip, ar tai bus pirmoje versijoje?

Atsakymas:

---

## 5. Pranešimai ir darbuotojai (reikia iki 7 etapo)

**D5. Įspėjimai.** Numatyta: **el. paštu ir Telegram** apie naujus užstatus, laimėtus automobilius, vėluojančius mokėjimus, prieigos prašymus ir sistemos problemas. Kokiais el. pašto adresais ir į kurį Telegram pokalbį ar grupę juos siųsti?

Atsakymas:

**5.2. Pagalbos darbuotojai.** Kas tvarkys grąžinimus, prieigos prašymus ir žymės automobilius atsiskaitytais, ir kiek tai žmonių? Kiekvienas gauna savo prisijungimą su dviejų veiksnių autentifikacija.

Atsakymas:

**5.3. Pagalbos valandos.** Klientai stato gyvai BidManager JAV aukcionų metu (maždaug 16:00–02:00 Lietuvos laiku). Ar tuo metu ar savaitgaliais kas nors pasiekiamas, jei klientui iškyla problema su paskyra?

Atsakymas:

---

## 6. Klientai ir registracija (reikia iki 1–2 etapų)

**D9. Kalbos.** Numatyta: lietuvių ir anglų. Ar paleidimui reikia rusų, lenkų, latvių ar ukrainiečių kalbų?

Atsakymas:

**D11. Telefono patvirtinimas.** Numatyta: prieš perkant planą privaloma tapatybės patikra (Ondato). Telefono numeris renkamas, bet SMS žinute **netikrinamas**. VINAS telefono numerių taip pat netikrina. Ar tinka?

Atsakymas:

**6.3. Kurios šalys.** Ar gali registruotis klientai ne iš Lietuvos (Latvija, Estija, Lenkija…)? Ar jiems reikia kitokių mokesčių ar pristatymo?

Atsakymas:

---

## 7. Svetainės turinys ir prekės ženklas (reikia iki paleidimo)

**7.1. Kontaktai svetainei:** telefono numeris, pagalbos el. paštas, adresas, darbo laikas ir pokalbių programėlių nuorodos (Telegram, WhatsApp, Viber).

Atsakymas:

**7.2. IAA partnerio ženklas.** Dizaine rodomas „IAA Market Alliance“ logotipas su užrašu „Oficialus IAA Market Alliance partneris Lietuvoje“. Prašome patvirtinti:

- kad IAA leidžia taip naudoti savo logotipą, ir kokias taisykles tam taiko,
- nuorodą į pranešimą spaudai ar skelbimą, į kurį turėtume nukreipti.

Atsakymas:

**7.3. Copart.** Ar esate Copart Registered Broker? Jei taip ir turite rašytinį patvirtinimą, galime rodyti ženklą kaip IAA atveju. Jei ne, svetainėje rašoma tik „Copart ir IAAI yra jų savininkų prekių ženklai“.

Atsakymas:

**7.4. Logotipo failai.** Logotipą paėmėme iš shipbaltic.com. Ar turite originalius failus (SVG ir baltą versiją tamsiam fonui) ir prekės ženklo gaires?

Atsakymas:

**7.5. Kas rašo tekstus?** Ar norite patvirtinti ar patys parašyti DUK atsakymus, „Kaip tai veikia“ ir planų aprašymus? Juodraščius, atitinkančius planą, jau parašėme.

Atsakymas:

---

## 8. Lotų duomenys ir nuotraukos

**8.1. Duomenų licencijos rizika.** Lotų duomenys ir nuotraukos gaunami iš apibara, kuri nėra susijusi su Copart ar IAAI. Rodant juos viešai ir laikant parduotų automobilių archyvą, gali kilti rizika jūsų aukcionų paskyroms. **Prašome raštu patvirtinti, kad prisiimate šią riziką**, arba nurodyti rodyti mažiau (pvz., tik prisijungusiems klientams).

Atsakymas:

**8.2. Brokerio patikros.** Ar norite žymėti lotus, kuriuos peržiūrėjote („patikrinta brokerio“), arba slėpti kai kuriuos lotus (pvz., automobilius, kurių negalima eksportuoti)? Numatyta: administravimo skydelyje galima abu, ir nieko daryti nebūtina.

Atsakymas:

---

## 9. Teisiniai klausimai

**9.1. Paslaugų teikimo sąlygos ir privatumo politika.** Kas jas rašo – jūs ar jūsų teisininkas? Statymų taisyklių, užstato, grąžinimo ir netesybų formuluotės turi tiksliai atitikti platformą. VINAS pagalbos puslapiai ir sąlygos vieni kitiems prieštarauja, ir to norime išvengti.

Atsakymas:

**9.2. Kuri įmonė.** Kuris juridinis asmuo valdo platformą ir priima užstatus? Prašome atsiųsti jo pavadinimą, įmonės kodą, PVM kodą ir adresą sąskaitoms ir svetainės poraštei. Poraštėje šiuo metu rašoma „Baltic Auto Shipping, Inc.“

Atsakymas:

**9.3. Sutartis su klientu.** Ar klientas šiuo metu ką nors pasirašo prieš statydamas per jus, pvz., įgaliojimą ar agentavimo sutartį? Ar platforma turėtų ją parodyti ir užfiksuoti, kad klientas su ja sutiko?

Atsakymas:

Notificaitonas apie laimejima ir

Del copart ir iaai kad nesusikurtu kazkokiu kitu accountu tik tuos kurie prikabinti.

