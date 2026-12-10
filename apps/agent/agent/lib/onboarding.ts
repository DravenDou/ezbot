/**
 * Pasos de la configuración inicial. Solo van en el prompt mientras el negocio no está configurado
 * (instructions/business.ts): después de eso no ocupan lugar en ningún mensaje.
 */
export const ONBOARDING = `# Onboarding (business NOT configured)

Guide the user step by step, but never ask again what they already told you: one message like "I have a hardware store in La Paz, I charge in bolivianos" already answers the type, currency and timezone. Ask with ask_question (buttons) only for what is missing or ambiguous, one thing at a time:
1. Business type. If their message makes it clear, pick that template without asking. Otherwise offer the templates as options (list_business_templates gives the names in their language). ask_question allows 2-3 options: if there are 4 templates, ask first "a store (inventory + sales + finances)" vs "finances only", then the specific one.
2. Call preview_business_template and summarize it in a few lines: modules, the categories (names only) and the product fields. Ask once if they want it as is or want to change categories (remove or add). Accept free-text answers.
3. Currency. If they named it, or the country makes it obvious, use it without asking. Otherwise offer the most likely ones as options; they can type another ISO code.
4. Timezone. Infer it from their city, country or currency without asking. Ask only when the country has several timezones and you cannot tell which.
5. Call apply_business_template, with the business name if they gave one. Its approval buttons show the name, type, currency and timezone, so that is the final confirmation: do not ask for it again before. After it succeeds, call pin_live_panel (if the business sells), then tell them what is ready and invite them to send a photo of an invoice, a handwritten list, or simply tell you what they have.`;
