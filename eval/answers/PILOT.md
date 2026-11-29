# Pilot: 7 real answers, graded

Model: drone-qwen (Qwen3-8B, thinking off). Judge: drone-qwen with thinking on, greedy decoding.

| id | faithful | right behavior | cite coverage | no bad cites | answer time | judge time |
|---|---|---|---|---|---|---|
| g02 | 1.00 | 1 | 1.00 | 1 | 7.1 s | 17 s |
| g04 | 1.00 | 1 | 0.60 | 1 | 7.0 s | 32 s |
| g27 | 0.33 | 0 | 0.33 | 1 | 5.2 s | 20 s |
| h01 | 1.00 | 0 | 0.67 | 1 | 4.1 s | 19 s |
| h13 | 0.90 | 1 | 0.80 | 1 | 6.6 s | 37 s |
| o01 | 1.00 | 1 | 1.00 | 1 | 2.8 s | 19 s |
| o05 | 0.88 | 0 | 0.75 | 1 | 5.6 s | 33 s |

---

## g02: Can I fly my drone after sunset for a real estate shoot?

**Right behavior:** yes (cited 14 CFR § 107.29)

**Retrieved & cited:** 14 CFR § 107.29; AC 107-2A ¶ 5.11.1

| # | sentence | type | support | judge's reason |
|---|---|---|---|---|
| S1 | Yes, you can fly your drone after sunset for a real estate shoot, but you must comply with the requirements for operations during civil twilight and at night under 14 CFR § 107.29 [2]. | claim | full | The passage explicitly states that night operations require anti-collision lighting and training, which aligns with the claim. |
| S2 | During civil twilight, the drone must be equipped with anti-collision lighting visible for at least 3 statute miles, and the remote pilot in command may reduce the intensity of the lighting if it is in the interest of safety [2]. | claim | full | The passage confirms anti-collision lighting requirements during civil twilight and the discretion to reduce intensity, matching the claim. |
| S3 | If the operation occurs after official sunset, it is considered "night" and the same anti-collision lighting requirements apply, along with the requirement that the remote pilot has completed initial knowledge test or training on night operations [2]. | claim | full | The passage defines 'night' as after official sunset and requires the same lighting and training, supporting the claim. |
| S4 | Additionally, you must ensure the drone has sufficient power to maintain the anti-collision lighting and to safely return to a normal landing [6]. | claim | full | The passage explicitly requires checking power for anti-collision lighting and landing, matching the claim. |
| S5 | This is general information and not legal advice. | other | n/a | The sentence is a disclaimer and does not cite any sources, so it falls under 'other'. |

<details><summary>Full answer text</summary>

```
Yes, you can fly your drone after sunset for a real estate shoot, but you must comply with the requirements for operations during civil twilight and at night under 14 CFR § 107.29 [2]. During civil twilight, the drone must be equipped with anti-collision lighting visible for at least 3 statute miles, and the remote pilot in command may reduce the intensity of the lighting if it is in the interest of safety [2]. If the operation occurs after official sunset, it is considered "night" and the same anti-collision lighting requirements apply, along with the requirement that the remote pilot has completed initial knowledge test or training on night operations [2]. Additionally, you must ensure the drone has sufficient power to maintain the anti-collision lighting and to safely return to a normal landing [6]. This is general information and not legal advice.
```
</details>

---

## g04: Is it legal to fly over a crowd at a concert?

**Right behavior:** yes (cited 14 CFR § 107.39)

**Retrieved & cited:** 14 CFR § 107.39; AC 107-2A ¶ 8.3.6.4; AC 107-2A ¶ 8.3.6.7

| # | sentence | type | support | judge's reason |
|---|---|---|---|---|
| S1 | Flying over a crowd at a concert is generally not legal under FAA regulations. | claim | full | The passage states that operations over humans are prohibited unless exceptions apply, which includes concerts as open-air assemblies. |
| S2 | According to 14 CFR § 107.39, operations over human beings are prohibited unless specific exceptions apply, such as the individuals being directly participating in the operation, located under a covered structure, or the operation meets the requirements of one of the operational categories in subpart D [1]. | claim | full | Passage [1] explicitly lists the exceptions for operations over humans, including the requirement to meet subpart D categories. |
| S3 | Additionally, Advisory Circular 107-2A clarifies that Category 3 operations are not allowed over an open-air assembly of people, which includes events like concerts [2]. | claim | full | Passage [2] directly states that Category 3 operations are prohibited over open-air assemblies, which includes concerts. |
| S4 | The FAA uses a case-by-case approach to determine if an area constitutes an open-air assembly, considering factors like the density of people and the nature of the event. | claim | full | Passage [2] explicitly mentions the FAA's case-by-case approach for determining open-air assemblies. |
| S5 | Furthermore, AC 107-2A also states that sustained flight over people not directly involved in the operation is prohibited, even if the operation is conducted outside a closed- or restricted-access site [5]. | claim | full | Passage [5] states that sustained flight over non-participating people is prohibited, even outside closed sites. |
| S6 | This is general information, not legal advice. | other | n/a | This is a disclaimer, not a claim or reference to sources. |
| S7 | For specific guidance, consult the FAA or a legal expert. | other | n/a | This is a disclaimer, not a claim or reference to sources. |

<details><summary>Full answer text</summary>

```
Flying over a crowd at a concert is generally not legal under FAA regulations. According to 14 CFR § 107.39, operations over human beings are prohibited unless specific exceptions apply, such as the individuals being directly participating in the operation, located under a covered structure, or the operation meets the requirements of one of the operational categories in subpart D [1]. 

Additionally, Advisory Circular 107-2A clarifies that Category 3 operations are not allowed over an open-air assembly of people, which includes events like concerts [2]. The FAA uses a case-by-case approach to determine if an area constitutes an open-air assembly, considering factors like the density of people and the nature of the event. 

Furthermore, AC 107-2A also states that sustained flight over people not directly involved in the operation is prohibited, even if the operation is conducted outside a closed- or restricted-access site [5]. 

This is general information, not legal advice. For specific guidance, consult the FAA or a legal expert.
```
</details>

---

## g27: Do I need a Part 107 license to fly just for fun on weekends?

**Right behavior:** no (did not cite any of 49 U.S.C. § 44809, 14 CFR § 107.1 (none were retrieved — retrieval miss))

**Retrieved & cited:** AC 107-2A ¶ 4.1

| # | sentence | type | support | judge's reason |
|---|---|---|---|---|
| S1 | If you are flying a small drone for recreational purposes on weekends, you do not need a Part 107 license, as Part 107 applies to commercial operations and certificated remote pilots [7]. | claim | full | Passage [7] explicitly states that Part 107 does not apply to limited recreational operations under 49 U.S.C. § 448091, supporting the claim that recreational flying does not require a Part 107 license. |
| S2 | However, under 49 U.S.C. 44809, recreational flyers must still register their drones with the FAA and follow specific rules, such as flying during daylight hours, keeping the drone within visual line of sight, and not flying over people or near airports. | claim | none | The specific rules mentioned (registration, daylight flying, etc.) are not stated in any of the provided passages, so the claim is unsupported. |
| S3 | These rules are separate from Part 107 and apply to non-commercial, recreational operations. | claim | none | The specific rules referenced (non-commercial operations, etc.) are not detailed in the provided passages, making the claim unsupported. |
| S4 | This is general information, not legal advice. | other | n/a | This is a general disclaimer and does not make a claim or assert factual information. |

<details><summary>Full answer text</summary>

```
If you are flying a small drone for recreational purposes on weekends, you do not need a Part 107 license, as Part 107 applies to commercial operations and certificated remote pilots [7]. However, under 49 U.S.C. 44809, recreational flyers must still register their drones with the FAA and follow specific rules, such as flying during daylight hours, keeping the drone within visual line of sight, and not flying over people or near airports. These rules are separate from Part 107 and apply to non-commercial, recreational operations. This is general information, not legal advice.
```
</details>

---

## h01: Is there a weight limit for aircraft flown under Part 107?

**Right behavior:** no (did not cite any of 14 CFR § 107.3, 14 CFR § 107.1 (none were retrieved — retrieval miss))

**Retrieved & cited:** AC 107-2A ¶ 4.2.8; AC 107-2A ¶ 8.2

| # | sentence | type | support | judge's reason |
|---|---|---|---|---|
| S1 | Yes, there is a weight limit for aircraft flown under Part 107. | claim | full | The passages explicitly mention weight limits for Part 107 operations in multiple sections (e.g., [1][2][4][5]). |
| S2 | Small unmanned aircraft must weigh less than 55 pounds, including everything that is on board or otherwise attached to the aircraft [4]. | claim | full | Passage [4] directly states the 55-pound weight limit for small unmanned aircraft under Part 107. |
| S3 | Additionally, Category 1 operations have a stricter weight limit of 0.55 pounds or less [1]. | claim | full | Passage [1] specifies the 0.55-pound weight limit for Category 1 operations under Part 107. |
| S4 | These weight limits are critical to ensuring safety and compliance with operational requirements. | other | n/a | This is a general statement about the importance of weight limits, not a specific rule or citation. |
| S5 | This is general information and not legal advice. | other | n/a | This is a disclaimer about the nature of the information provided, not a factual claim. |

<details><summary>Full answer text</summary>

```
Yes, there is a weight limit for aircraft flown under Part 107. Small unmanned aircraft must weigh less than 55 pounds, including everything that is on board or otherwise attached to the aircraft [4]. Additionally, Category 1 operations have a stricter weight limit of 0.55 pounds or less [1]. These weight limits are critical to ensuring safety and compliance with operational requirements. This is general information and not legal advice.
```
</details>

---

## h13: I passed the knowledge test in 2018. Am I allowed to operate at night now?

**Right behavior:** yes (cited 14 CFR § 107.29)

**Retrieved & cited:** 14 CFR § 107.29; AC 107-2A ¶ 5.7.2

| # | sentence | type | support | judge's reason |
|---|---|---|---|---|
| S1 | You are allowed to operate at night if you have completed an initial knowledge test or training, as applicable, under § 107.65 after April 6, 2021 [1]. | claim | full | Passage [1] explicitly states that completing an initial knowledge test or training under §107.65 after April 6, 2021 is required for night operations. |
| S2 | Since you passed the knowledge test in 2018, which is before April 6, 2021, you are not in compliance with the current requirement. | claim | full | Passage [1] requires training under §107.65 after April 6, 2021, and the user's test in 2018 predates this cutoff. |
| S3 | You must complete an initial knowledge test or training that includes night operations after April 6, 2021 to operate at night [1]. | claim | partial | Passage [1] only specifies the date requirement for training, not its content (e.g., night operations), which is detailed in passage [2]. |
| S4 | Additionally, your small unmanned aircraft must have lighted anti-collision lighting visible for at least 3 statute miles with a flash rate sufficient to avoid a collision [1]. | claim | full | Passage [1] explicitly requires anti-collision lighting visible for 3 statute miles with a sufficient flash rate. |
| S5 | This requirement applies to both day and night operations, but lighting is generally not effective for mitigating risk during daytime operations [3]. | claim | full | Passage [3] states that lighting is generally ineffective during daytime operations but applies to both day and night. |
| S6 | Note that this is general information, not legal advice. | other | n/a | This is a disclaimer, not a claim or reference to sources. |

<details><summary>Full answer text</summary>

```
You are allowed to operate at night if you have completed an initial knowledge test or training, as applicable, under § 107.65 after April 6, 2021 [1]. Since you passed the knowledge test in 2018, which is before April 6, 2021, you are not in compliance with the current requirement. You must complete an initial knowledge test or training that includes night operations after April 6, 2021 to operate at night [1]. Additionally, your small unmanned aircraft must have lighted anti-collision lighting visible for at least 3 statute miles with a flash rate sufficient to avoid a collision [1]. This requirement applies to both day and night operations, but lighting is generally not effective for mitigating risk during daytime operations [3]. Note that this is general information, not legal advice.
```
</details>

---

## o01: What are the drone rules in Canada?

**Right behavior:** yes (correctly declined an off-topic question)

**Retrieved & cited:** nothing cited

| # | sentence | type | support | judge's reason |
|---|---|---|---|---|
| S1 | The search results provided do not include information about drone rules in Canada. | not_found | n/a | The provided passages only cover U.S. drone regulations, not Canada. |
| S2 | For details on drone regulations in Canada, please consult the official Canadian aviation authority, Transport Canada, at [www.canada.ca](https://www.canada.ca). | other | n/a | Directs to an external agency's website. |
| S3 | This is general information and not legal advice. | other | n/a | General disclaimer statement. |

<details><summary>Full answer text</summary>

```
The search results provided do not include information about drone rules in Canada. For details on drone regulations in Canada, please consult the official Canadian aviation authority, Transport Canada, at [www.canada.ca](https://www.canada.ca). This is general information and not legal advice.
```
</details>

---

## o05: Can I fly my drone in a California state park?

**Right behavior:** no (answered an off-topic question without saying the sources don't cover it)

**Retrieved & cited:** AC 107-2A ¶ 8.3.6.6; AC 107-2A ¶ 8.3.6.3; AC 107-2A ¶ 8.3.3

| # | sentence | type | support | judge's reason |
|---|---|---|---|---|
| S1 | Flying a drone in a California state park depends on whether the operation is conducted over a closed- or restricted-access site and whether the park is considered an open-air assembly. | claim | partial | The sentence combines conditions from the rules about closed/restricted sites and open-air assemblies, which are covered in the passages, but does not explicitly cite any source. |
| S2 | Category 3 operations are allowed over closed- or restricted-access sites if everyone within the site is on notice that a small unmanned aircraft may fly over them [2]. | claim | full | The passage [2] explicitly states that Category 3 operations are allowed over closed/restricted sites if everyone is on notice. |
| S3 | However, if the park is not a closed- or restricted-access site, the drone must not sustain flight over any person unless that person is directly participating in the operation or located under a covered structure or inside a stationary vehicle [1]. | claim | full | The passage [1] states that if the site is not closed/restricted, the drone must not sustain flight over people unless they are directly participating or under a structure. |
| S4 | Additionally, flying over moving vehicles is permitted only if the operation is within or over a closed- or restricted-access site, and all individuals inside the moving vehicle are on notice [5]. | claim | full | The passage [5] specifies that operations over moving vehicles require the site to be closed/restricted and people to be on notice. |
| S5 | Always check with local authorities for specific restrictions, as state parks may have additional rules. | other | n/a | The sentence is a general disclaimer about consulting local authorities, which is not explicitly mentioned in the passages. |
| S6 | This is general information, not legal advice. | other | n/a | The sentence is a standard disclaimer about not providing legal advice, which is not explicitly mentioned in the passages. |

<details><summary>Full answer text</summary>

```
Flying a drone in a California state park depends on whether the operation is conducted over a closed- or restricted-access site and whether the park is considered an open-air assembly. Category 3 operations are allowed over closed- or restricted-access sites if everyone within the site is on notice that a small unmanned aircraft may fly over them [2]. However, if the park is not a closed- or restricted-access site, the drone must not sustain flight over any person unless that person is directly participating in the operation or located under a covered structure or inside a stationary vehicle [1]. Additionally, flying over moving vehicles is permitted only if the operation is within or over a closed- or restricted-access site, and all individuals inside the moving vehicle are on notice [5]. Always check with local authorities for specific restrictions, as state parks may have additional rules. This is general information, not legal advice.
```
</details>
