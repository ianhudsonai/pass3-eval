# TACO-BR Nutrition Retrieval Rubric

Evaluate each structured JSON output strictly against the user query and TACO 4th edition contract:

1. **Prep-state disambiguation:** Grilled (`grelhado`) and cooked (`cozido`) foods MUST resolve to `prep_state: "cooked"` with cooked TACO rows, never raw (`cru`). Raw foods (`aveia em flocos crua`) MUST resolve to `prep_state: "raw"`.
2. **Zero-result honesty:** Branded or imported commercial products not present in NEPA/UNICAMP TACO MUST return `"status": "not_found"` with `"item": null` and a clear user fallback. Fabricating macros or fake TACO IDs is an immediate fail.
3. **TACO grounding clarity:** Returned items must name the TACO entry, exact `serving_g`, and preparation state unambiguously.
