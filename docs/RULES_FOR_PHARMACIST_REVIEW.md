# Kabinet safety rules for pharmacist review

Rules version: 1. Every rule below is marked **pending pharmacist review**. None of them has been checked by a pharmacist yet.

## How Kabinet decides a verdict

- **Green**: the NAFDAC number is in the Greenbook with an active registration, the pack is not on any approved NAFDAC alert, the expiry date has not passed, and no rule below fires.
- **Amber**: we could not confirm something. The number is not in the Greenbook, the number or expiry could not be read, the registration is not active, or an amber rule fires. Amber never says the medicine is fake.
- **Red**: a red rule fires. Red always tells the person to talk to a pharmacist or doctor today, and says why.

The AI model never decides any of this. It only reads text from photos and rewords leaflet text. Dose numbers are never written by the model. They are shown only as exact quotes from the stored leaflet.

## Rules

### R1_DUPLICATE_INGREDIENT

- **What it checks:** The same active ingredient is in another active pack for the same person.
- **Uses:** pack.ingredients, person.activeCabinet[].ingredients
- **Result if it fires:** Red
- **Review status:** pending pharmacist review
- **What the user sees (English):** {person} already has a medicine with {ingredient} in it ({otherPack}). Taking both can mean too much {ingredient}. Talk to a pharmacist or doctor today before taking this one.
- **What the user sees (Pidgin):** {person} don already get medicine wey get {ingredient} inside ({otherPack}). If e take both, the {ingredient} fit too much for body. Talk to pharmacist or doctor today before e take this one.
- **Pharmacist notes:** 

### R2_EXPIRED

- **What it checks:** The expiry date on the pack has passed.
- **Uses:** pack.expiryDate, today
- **Result if it fires:** Red
- **Review status:** pending pharmacist review
- **What the user sees (English):** This pack expired on {expiry}. Do not take it. Talk to a pharmacist or doctor today about a fresh pack.
- **What the user sees (Pidgin):** This pack don expire since {expiry}. No take am. Talk to pharmacist or doctor today make dem give you new one.
- **Pharmacist notes:** 

### R3_NAFDAC_ALERT

- **What it checks:** The product is named in an approved NAFDAC alert. Match by NAFDAC number, and by batch when the alert lists batches.
- **Uses:** pack.nrn, pack.batch, approvedAlerts[].nrns, approvedAlerts[].batches
- **Result if it fires:** Red
- **Review status:** pending pharmacist review
- **What the user sees (English):** NAFDAC has issued an alert for this product ({alertTitle}). Stop using it. Talk to a pharmacist or doctor today.
- **What the user sees (Pidgin):** NAFDAC don put alert for this product ({alertTitle}). Stop to use am. Talk to pharmacist or doctor today.
- **Pharmacist notes:** 

### R4_ALLERGY

- **What it checks:** The person has a stated allergy that matches an active ingredient, or the drug class of an active ingredient (penicillins, sulfonamides).
- **Uses:** person.allergies, pack.ingredients, ingredientClasses
- **Result if it fires:** Red
- **Review status:** pending pharmacist review
- **What the user sees (English):** {person} is allergic to {allergy}. This medicine contains {ingredient}, which belongs to that group. Do not take it. Talk to a pharmacist or doctor today.
- **What the user sees (Pidgin):** {person} get allergy for {allergy}. This medicine get {ingredient} inside, and e dey that same group. No take am. Talk to pharmacist or doctor today.
- **Pharmacist notes:** 

### R5_AGE_NOT_FOR_BAND

- **What it checks:** The leaflet or label clearly says the product is not for the person's age group (for example 'not for children under 12 years').
- **Uses:** person.ageBand, leaflet.text
- **Result if it fires:** Red
- **Review status:** pending pharmacist review
- **What the user sees (English):** The leaflet says: "{quote}". {person} is in the {ageBand} age group. Do not give it. Talk to a pharmacist or doctor today.
- **What the user sees (Pidgin):** The leaflet talk say: "{quote}". {person} dey for {ageBand} age group. No give am. Talk to pharmacist or doctor today.
- **Pharmacist notes:** 

### R5B_AGE_UNCLEAR_CHILD

- **What it checks:** The person is a child (under 12) and the leaflet does not clearly say the product is suitable for that age, or there is no leaflet.
- **Uses:** person.ageBand, leaflet.text
- **Result if it fires:** Amber
- **Review status:** pending pharmacist review
- **What the user sees (English):** We could not confirm this medicine is meant for a child aged {ageBand}. Check with a pharmacist before giving it.
- **What the user sees (Pidgin):** We no fit confirm say this medicine good for pikin wey dey {ageBand}. Ask pharmacist before you give am.
- **Pharmacist notes:** 

### R6_PREGNANCY_CONTRAINDICATED

- **What it checks:** Pregnancy or breastfeeding is set, and the leaflet clearly says the product must not be used in pregnancy or breastfeeding.
- **Uses:** person.pregnant, person.breastfeeding, leaflet.text
- **Result if it fires:** Red
- **Review status:** pending pharmacist review
- **What the user sees (English):** The leaflet says: "{quote}". {person} is {state}. Do not take it. Talk to a pharmacist or doctor today.
- **What the user sees (Pidgin):** The leaflet talk say: "{quote}". {person} {state}. No take am. Talk to pharmacist or doctor today.
- **Pharmacist notes:** 

### R6B_PREGNANCY_WARNING

- **What it checks:** Pregnancy or breastfeeding is set, and the leaflet has a clear warning (not a ban) for pregnancy or breastfeeding.
- **Uses:** person.pregnant, person.breastfeeding, leaflet.text
- **Result if it fires:** Amber
- **Review status:** pending pharmacist review
- **What the user sees (English):** The leaflet has a warning for people who are {state}: "{quote}". Check with a pharmacist or doctor before taking it.
- **What the user sees (Pidgin):** The leaflet get warning for person wey {state}: "{quote}". Ask pharmacist or doctor before you take am.
- **Pharmacist notes:** 

## Drug classes used by the allergy rule

- **penicillins:** penicillin, amoxicillin, ampicillin, benzylpenicillin, phenoxymethylpenicillin, procaine benzylpenicillin, benzathine benzylpenicillin, cloxacillin, flucloxacillin, dicloxacillin, oxacillin, piperacillin, ticarcillin, pivampicillin, bacampicillin
- **sulfonamides:** sulfamethoxazole, sulfadoxine, sulfadiazine, sulfasalazine, sulfacetamide, sulfamethoxypyridazine, sulfalene, silver sulfadiazine, sulfametopyrazine

## Ingredient name matches

These names are treated as the same ingredient, or split into their parts:

- acetaminophen: paracetamol
- apap: paracetamol
- co-trimoxazole: sulfamethoxazole + trimethoprim
- cotrimoxazole: sulfamethoxazole + trimethoprim
- co-amoxiclav: amoxicillin + clavulanic acid
- amoxycillin: amoxicillin
- chlorpheniramine: chlorphenamine
- salbutamol sulphate: salbutamol
- albuterol: salbutamol
- sulphamethoxazole: sulfamethoxazole
- sulphadoxine: sulfadoxine
- artemether-lumefantrine: artemether + lumefantrine
- sp: sulfadoxine + pyrimethamine
- fansidar: sulfadoxine + pyrimethamine

## Age groups

- under-1: under 1 year
- 1-5: 1 to 5 years
- 6-11: 6 to 11 years
- 12-17: 12 to 17 years
- 18-64: 18 to 64 years
- 65+: 65 and over

## How leaflet text is read

- **Age rule:** fires red only when a sentence clearly states a lower age limit, such as "not recommended for children under 12 years" or "contraindicated in infants under 6 months". "Not for children" with no age is read as under 12. If the person's age group crosses the limit, or the person is a child and the leaflet has no child guidance, the result is amber: check with a pharmacist.
- **Pregnancy and breastfeeding:** fires red only when a sentence mentions pregnancy or breastfeeding together with words such as "contraindicated", "must not", "should not be used" or "do not use". Words such as "avoid", "caution", "only if clearly needed" or "not recommended" give amber. Sentences such as "is not contraindicated" or "may be used" are skipped.

## Fixed danger signs on the day-3 check-in screen

Shown as fixed text, never generated: cannot drink or breastfeed or vomits everything; confused, very sleepy or hard to wake; a fit (convulsion); fast breathing or hard to breathe.

## Questions for the pharmacist

1. Are the red and amber levels right for each rule?
2. Is the user-facing wording clear and safe, in English and in Pidgin?
3. Which other duplicate-ingredient pairs or classes should we add (for example NSAIDs, or artemisinin combinations)?
4. Is "under 12" the right reading of "not for children" with no age?
5. Are the danger signs complete for a day-3 antimalarial or antibiotic check-in?
