# Klausimai brokeriui

Parengta 2026-11-24. Šis sąrašas pakeičia `phase-0/broker-questions.md` (2026-11-21). Jame palikti visi to failo klausimai, į kuriuos dar neatsakyta, ir pridėta:

- klausimų apie tai, kaip klientai galėtų patys statyti per AuctionGate (D1),
- klausimų, kurie iškilo kuriant ekranų dizainą.

**Kaip naudotis:**

- Prie kiekvieno klausimo parašyta, kodėl jis svarbus ir kuri kūrimo dalis laukia atsakymo.
- **Numatyta** – tai, ką sukursime, jei atsakymo nebus. Vėliau tai galima pakeisti, bet pakeisti jau sukūrus tą dalį kainuoja daugiau.
- Prašome atsakyti raštu, po žodžiu **Atsakymas**. Užtenka atsakyti į šį dokumentą.
- Žymenys (A1, D2…) atitinka atvirus klausimus `IMPLEMENTATION-PLAN.md` §10 skyriuje.

**Kūrimas nelaukia šių atsakymų.** Kol atsakymų nėra, naudojamos numatytosios reikšmės iš `IMPLEMENTATION-PLAN.md` §10 „Development defaults“, o gavus atsakymus viskas pataisoma. Atsakymų reikia iki paleidimo.

**Skubiausi:** A1, D10, įkainiai (D4), AuctionGate 1 skyrius ir 9 skyrius (teisiniai klausimai).

---

## Demonstracinės paskyros (vietinė demonstracija)

Šios paskyros yra tik kūrėjo kompiuteryje, demonstracinėje duomenų bazėje su bandomaisiais duomenimis. Mokėjimai ir tapatybės patikra imituojami, todėl niekas nenuskaičiuojama ir tikrų dokumentų nereikia. Svetainę atidarykite adresu `http://localhost:3000`.

| Vaidmuo                     | Prisijungimo puslapis | El. paštas                   | Slaptažodis                | Ką galima išbandyti                                                                                                                                                                                                                    |
| --------------------------- | --------------------- | ---------------------------- | -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Klientas                    | `/lt/sign-in`         | `demo.customer@demo.invalid` | `RFvCEjj_Jz-4OE-JVVqxxdH-` | El. paštas ir tapatybė patvirtinti, apmokėtas Basic planas, 10 000 $ pirkimo galia. Naršykite lotus, atidarykite galutinės kainos skaičiuoklę.                                                                                         |
| Administratorius (brokeris) | `/admin/sign-in`      | `demo.admin@demo.invalid`    | `C0FqKV_wCTzfkQUlP68w0-0I` | Užstatai, planai, įkainių kortelės, duomenų sinchronizavimas. Pirmą kartą prisijungus reikės nustatyti dviejų veiksnių prisijungimą: nuskenuokite QR kodą autentifikavimo programėle (Google Authenticator, Microsoft Authenticator…). |

Tai tik demonstraciniai slaptažodžiai. Tikroje svetainėje paskyros gaus savo slaptažodžius.

---

## 1. Statymų taisyklės (reikia iki 6 etapo)

**A1. Du klientai nori to paties automobilio.** Statome iš vienos Copart/IAAI paskyros, todėl galima pateikti tik vieną iš jų maksimalių statymų. Kurią taisyklę taikyti?

(„Maksimalus statymas“ – didžiausia kaina, kurią klientas sutinka mokėti už automobilį. Jūsų darbuotojai aukcione stato už jį iki tos sumos. Kadangi visi klientai stato per vieną jūsų paskyrą, aukcionas mato tik vieną pirkėją. Jūsų darbuotojai negali statyti prieš save už du klientus, todėl platforma prieš aukcioną turi išrinkti vieną klientą kiekvienam automobiliui.)

- **1 variantas: iškart perimamas statymas.** Naujas statymas turi būti tik didesnis už dabartinį didžiausią (bent 1 $). Ankstesniam klientui iškart pranešama, kad jo statymas aplenktas. Didesnio statymo vėliau atšaukti negalima.
    - („Perimamas“: klientas B pateikia didesnį maksimalų statymą automobiliui, kuriam jau statė klientas A, ir B statymas pakeičia A statymą.)
    - („Didesnis bent 1 $“: laimi bet koks didesnis statymas, kaip VINAS. Jei norite, kad klientai neperimtų automobilių mažais padidinimais, didesnį minimalų žingsnį, pvz., 100 $, galima nustatyti vienu nustatymu.)
    - („Aplenktas“: A statymas nebegalioja. A rezervuota pirkimo galia iškart atlaisvinama, ir A gali vėl statyti daugiau arba statyti kitam automobiliui.)
    - („Atšaukti negalima“: kai B išstūmė A, B nebegali atsiimti statymo. Kitaip B galėtų išstumti A, tada atšaukti, ir už automobilį niekas nestatytų.)
    - (Klientai nemato kito kliento sumos, tik „kažkas jau statė; jums reikia bent X $“.)
- **2 variantas: uždari statymai.** Klientai nemato vieni kitų statymų. Likus valandai iki aukciono pateikiame didžiausią, o esant vienodiems statymams laimi ankstesnis. Kitiems tuo metu pranešama, kad jie pralaimėjo.
    - („Uždari“: kaip užklijuotas vokas. Tam pačiam automobiliui statyti gali keli klientai, ir niekas nežino, ar kas nors kitas statė.)
    - („Likus valandai iki aukciono“: tai statymų pabaiga, kai statymai užrakinami ir perduodami jūsų darbuotojams. Tą akimirką platforma išrenka didžiausią statymą ir perduoda jį darbuotojams.)
    - („Esant vienodiems statymams laimi ankstesnis“: jei du klientai abu pastatė po 6 000 $, automobilis atitenka tam, kuris statė pirmas.)
    - („Tuo metu pranešama, kad pralaimėjo“: kiti klientai tik statymų pabaigoje sužino, kad jų statymas nebus pateiktas. Iki tol visų jų pirkimo galia lieka rezervuota.)

2 variantu piktnaudžiauti neįmanoma. Pagal 1 variantą klientas gali sužinoti kito kliento maksimalią sumą, statydamas mažais žingsniais. (Kaskart, kai jam pranešama, kad statymas per mažas, jis priartėja; esant 1 $ žingsniui, jis gali ją sužinoti tiksliai.)

(Trumpai: 1 variantas klientams atsako iškart, bet juo šiek tiek lengviau piktnaudžiauti. 2 variantas sąžiningesnis, bet klientai tik likus 1 valandai iki aukciono sužino, ar jų statymas bus pateiktas.)

Numatyta: 1 variantas, žingsnis 1 $.

Atsakymas: 100$ maziausia suma.

**1.2. Ar klientas gali atšaukti arba sumažinti įprastą statymą iki statymų pabaigos?** Numatyta:

- Taip, statymą galima atšaukti arba pakeisti iki statymų pabaigos.
- Perimto statymo atšaukti negalima (1 variantas aukščiau).

Atsakymas:

**1.3. Kaip jūsų darbuotojai stato pagal kliento maksimalų statymą?** Ar jie stato tik tiek, kiek reikia (tada klientas gali laimėti pigiau), ar iškart iki maksimumo? Ar jie naudoja Copart/IAAI išankstinius statymus, ar stato gyvai? Puslapiuose „Kaip tai veikia“ ir „Statymų taisyklės“ žadama, kad „galite laimėti pigiau nei jūsų maksimalus statymas“.

Atsakymas:

**1.4. Ar 1 valandos statymų pabaiga tinka?** Pasibaigus statymams, jie užrakinami ir perduodami jūsų darbuotojams. Ar valandos užtenka visiems statymams suvesti? Gal norėtumėte kito laiko, arba skirtingo laiko Copart ir IAAI?

Atsakymas:

**1.5. „Laimėta, laukiama pardavėjo patvirtinimo“.** Kai automobilis parduodamas žemiau pardavėjo rezervinės kainos („On approval“ / „On minimum bid“), kiek paprastai trunka patvirtinimas? Ar tuo metu kliento statymas įpareigojantis? Numatyta: pirkimo galia lieka rezervuota, kol pažymėsite laimėta arba pralaimėta.

Atsakymas:

**1.6. Automobilis parduodamas arba dingsta iki statymų pabaigos** (pvz., kažkas jį nuperka per Buy Now). Numatyta: statymas atšaukiamas automatiškai, ir klientui pranešama. Ar tinka?

Atsakymas:

**D8. Buy Now.** Pirmoje versijoje nebus. Ar vėliau kliento Buy Now turėtų būti **iškart įvykdomas pirkimas**, ar **užklausa**, kurią patvirtina jūsų darbuotojai?

Atsakymas:

---

## 2. Planai, užstatai ir pirkimo galia (reikia iki 2 etapo)

**D10. Planų lygiai.** Kiekvienam planui reikia:

- užstato,
- pirkimo galios,
- kiek statymų gali būti aktyvūs vienu metu,
- didžiausios sumos vienam automobiliui, jei tokia yra.

Užstatas imamas **eurais** pagal fiksuotą kainą, o pirkimo galia yra **JAV doleriais**. Taip išvengiama 2 % Stripe valiutos keitimo mokesčio lietuviškoms kortelėms. Eurų kainą galite pakeisti bet kada, pvz., kai valiutų kursas stipriai pasikeičia.

Šiuo metu turime **tris skirtingus pavyzdinių skaičių rinkinius**, todėl reikia jūsų tikrų:

| Kur                             | Planai                                                                                                                                     |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| Ankstesnis klausimų sąrašas     | Basic 1 350 € → 10 000 $, 2 statymai · Standard 2 700 € → 30 000 $, 5 statymai · Pro 4 500 € → 50 000 $, 10 statymų                        |
| Plano §10 numatytosios reikšmės | Basic 1 500 $ → 10 000 $, 2 statymai · Standard 3 000 $ → 30 000 $, 5 statymai · Pro 5 000 $ → 50 000 $, 10 statymų                        |
| Ekranų dizainas                 | Starter 700 € → 5 000 $, 2 statymai · Standard 1 350 € → 10 000 $, 5 statymai · Pro 3 300 € → 25 000 $, 10 statymų · Dealer (individualus) |

Palyginimui, VINAS siūlo 1 000 $ → 10 000 $ (5 automobiliai), 2 500 $ → 50 000 $ ir 5 000 $ → 200 000 $.

Jūsų lygiai (pavadinimai, užstatas, pirkimo galia, aktyvūs statymai, maksimumas vienam automobiliui):

**2.2. Prekiautojai ir įmonės.** Ar prekiautojai gauna individualius planus? Jei taip:

- Koks užstatas ir pirkimo galia?
- Ar jiems taikomas kitoks brokerio mokestis?
- Ar jiems reikia sąskaitų įmonei su PVM kodu?

Atsakymas:

**D3. Pirkimo galia po to, kai laimėtas automobilis apmokėtas.** Numatyta: ji grąžinama, kai tik administravimo skydelyje pažymite automobilį **apmokėtu**. VINAS veikia taip pat. Ar ji turėtų būti grąžinama tuo metu, vėliau ar išvis negrąžinama?

Atsakymas:

**D2. Grąžinimai, kai yra atvirų statymų.** Numatyta:

- Grąžinimas **blokuojamas**, kol klientas turi aktyvių statymų arba neapmokėtą laimėtą automobilį.
- Jei grąžinimas ar ginčas (chargeback) vis tiek įvyksta per Stripe, kliento pirkimo galia iškart sumažinama, o jūs gaunate įspėjimą. Jo atviri statymai automatiškai **neatšaukiami**.

Ar tinka, ar kitaip?

Atsakymas:

**2.5. Kiek trunka grąžinimai.** Ar pinigai grąžinami į kortelę, kuria klientas mokėjo? DUK šiuo metu rašoma „5–10 darbo dienų“ grąžinimams į kortelę. Ar yra įspėjimo terminas arba mokestis, kurį pasiliekate?

Atsakymas:

**2.6. Neapmokėtas laimėtas automobilis (netesybos).** Kai klientas nesumoka už laimėtą automobilį, kiek užstato pasiliekate?

- visą užstatą,
- tikrąją Copart/IAAI baudą (JAV doleriais, kurią įvesdami perskaičiuojate į eurus), ar
- fiksuotą sumą?

Ar paskyra taip pat blokuojama?

Atsakymas:

**2.7. Apmokėjimo terminas po laimėjimo.** Plane numatyta 2 JAV darbo dienos Copart ir 4 IAAI, iki 17:00 Niujorko laiku. Ar tai jūsų terminai klientams, ar pinigų jums reikia anksčiau, kad spėtumėte sumokėti aukcionui?

Atsakymas:

**2.8. Užstato panaudojimas automobilio kainai.** VINAS to niekada nedaro. Ar kada nors norite užstatą panaudoti kaip dalį mokėjimo už automobilį? Jei ne, šį veiksmą pašalinsime.

Atsakymas:

**2.9. Plano keitimas į didesnį.** Numatyta: klientas sumoka tik skirtumą, o nauja pirkimo galia galioja iškart. Ar tinka?

Atsakymas:

**2.10. Stripe paskyra.** Ar yra Stripe paskyra įmonės vardu? Kas jos savininkas ar administratorius? Prašome patvirtinti, kad galima įjungti **banko pavedimus eurais (SEPA)**. Ar norėtumėte pasiūlyti nedidelę nuolaidą už užstato apmokėjimą pavedimu? Jis kainuoja apie 5 €, o kortelės – maždaug 1,5–3 %.

Atsakymas:

---

## 3. Klientai stato patys per AuctionGate (D1, vėlesnis etapas)

Klausėte, ar bendras paskyras galima išduoti automatiškai. AuctionGate API gali:

- sukurti „sub-bidder“ prisijungimą,
- susieti jį su jūsų Copart ir IAAI paskyromis,
- nustatyti jo limitus: maksimumą vienam statymui, aktyvių statymų skaičių, aktyvių statymų sumą, neapmokėtų automobilių skaičių,
- jį įjungti ir išjungti,
- pranešti mums, kai tas klientas **nuperka** automobilį.

Jis **negali**:

- pranešti apie statymus, aplenkimus ar pralaimėjimus,
- suteikti prieigos tik vienam aukcionui,
- ištrinti prisijungimo.

Taigi platforma apie pirkimą sužinotų tik jam įvykus. Nuo per didelių statymų klientą sulaikytų tik AuctionGate limitai.

**3.1. Kaip tai veikia dabar?** Kai klientas dabar prašo bendros paskyros:

- Kokį įrankį naudojate (BidManager, AuctionGate, kitą)?
- Kas ją sukuria ir kiek tai užtrunka?
- Kokius limitus nustatote?

Atsakymas:

**3.2. Jūsų aukcionų paskyros.** Kiek Copart ir IAAI paskyrų naudoja klientai? Ar visiems po vieną kiekvieno aukciono, ar kelios?

Atsakymas:

**3.3. Du klientai tam pačiam automobiliui.** Kas nutinka, kai du klientai toje pačioje bendroje paskyroje stato tam pačiam lotui? Ar jie kelia kainą vienas prieš kitą? Ar aukcionas juos mato kaip vieną pirkėją? Kaip tai sprendžiate dabar?

Atsakymas:

**3.4. AuctionGate prenumerata.** Ar jau naudojate AuctionGate? Ar jūsų plane yra **API prieiga** (mygtukas „Generate API token“ valdymo skydelyje)? Kiek tai kainuoja vienam sub-bidder arba per mėnesį?

Atsakymas:

**3.5. Kada prieigą suteikti ir atimti?** Mūsų pasiūlymas:

- **Suteikiama:** po tapatybės patikros ir sumokėto užstato, kai klientas jos paprašo.
- **Išjungiama:** kai laimėtas automobilis neapmokėtas iki termino, kai užstatas grąžintas arba kai užblokuojate klientą.

Ar teisingai? Ar dar kas nors turėtų ją išjungti?

Atsakymas:

**3.6. Vienas būdas ar abu?** Ar klientas gali vienu metu naudotis ir „mes statome už jus“, ir „statau pats“? Leidus abu, tą pačią pirkimo galią būtų galima išleisti du kartus. Numatyta: vienu metu tik vienas būdas, pasirenkamas paskyroje.

Atsakymas:

**3.7. Limitai.** Ar vieno statymo limitas yra plano maksimumas vienam automobiliui? Ar aktyvių statymų suma yra kliento turima pirkimo galia? Ar leisti Buy Now pačių statantiems klientams (AuctionGate tam turi jungiklį)?

Atsakymas:

**3.8. Prisijungimo duomenys.** AuctionGate nesiunčia kvietimo. Prisijungimą ir sugeneruotą slaptažodį parodytume vieną kartą kliento paskyroje. Ar tinka, ar turite kitą pageidaujamą būdą?

Atsakymas:

**3.9. Bandymas.** Ar galime jūsų paskyroje sukurti vieną bandomąjį sub-bidder (išjungtą)? Juo patikrintume, ar limitai veikia gyvų statymų metu ir ar išjungimas nutraukia atvirą sesiją. AuctionGate neturi bandomosios aplinkos.

Atsakymas:

**3.10. Leidimas.** Prašome **raštu** paklausti savo Copart ir IAAI atstovų, ar klientai gali statyti per jūsų brokerio paskyras naudodami tokius įrankius kaip AuctionGate ar BidManager.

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

## 5. Pranešimai ir darbuotojai (reikia iki 6 etapo)

**D5. Pranešimai apie statymus.** Numatyta: **el. paštas ir Telegram** apie kiekvieną naują statymą, padidinimą ir atšaukimą. Kurie el. pašto adresai ir kuris Telegram pokalbis ar grupė turėtų juos gauti?

Atsakymas:

**5.2. Darbuotojai.** Kas statys ir kiek bus žmonių? Ar kiekvienam reikia atskiro prisijungimo? Kiekvienas darbuotojo prisijungimas naudoja dviejų veiksnių autentifikavimą.

Atsakymas:

**5.3. Aukcionų laikas.** Kas dirba JAV aukcionų metu, maždaug 16:00–02:00 Lietuvos laiku? Ar kas nors budi savaitgaliais?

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
