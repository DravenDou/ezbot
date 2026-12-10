import { defineMemory, defineMemoryProvider } from "eve/memory";
import { defineTool } from "eve/tools";
import { z } from "zod";
import { core } from "./lib/core.ts";
import { run } from "./lib/result.ts";

/**
 * Memoria del dueño en Postgres (assistant.memories). Antes de cada turno se recuerda la lista completa como un
 * solo registro con id fijo: si no cambió, no se agrega nada y el prompt sigue en caché; si cambió, se agrega la
 * versión nueva al final (supersede "append") sin reescribir lo anterior.
 */
const provider = defineMemoryProvider({
  recall: {
    async "turn.started"() {
      const config = await core().setup.getBusiness();
      if (!config) return null;
      const list = await core().assistant.listMemories();
      const lines = list.map((m) => `#${m.number}${m.scope === "personal" ? " (personal)" : ""} ${m.text}`);
      return {
        messages: [
          {
            id: "owner-facts",
            content: `<owner_memory>\n${lines.length ? lines.join("\n") : "(nothing saved yet)"}\n</owner_memory>`,
          },
        ],
      };
    },
  },
  async tools() {
    return {
      remember: defineTool({
        description:
          "Save a lasting fact or preference the owner tells you or asks you to remember ('los sábados cierro a las 14', 'a Juan le fío hasta 200', " +
          "'prefiero los reportes cortos'). Not for to-dos (use add_note) nor for business data the system already keeps. " +
          "To change a saved fact, pass replaces with its number.",
        inputSchema: z.object({
          text: z.string().min(1).max(500).describe("One self-contained sentence in the owner's language."),
          scope: z.enum(["business", "personal"]).optional(),
          replaces: z.number().int().positive().optional(),
        }),
        async execute(input) {
          return run(async () => ({ memory: await core().assistant.remember(input) }));
        },
      }),
      forget: defineTool({
        description: "Forget a saved fact, by number or a few words of it.",
        inputSchema: z.object({ number: z.number().int().positive().optional(), query: z.string().optional() }),
        async execute(input) {
          return run(async () => ({ forgotten: await core().assistant.forget(input) }));
        },
      }),
    };
  },
});

export default defineMemory({
  description: "Facts and preferences the owner asked you to remember.",
  provider,
  // Un solo negocio y un solo dueño: una sola memoria, también para los mensajes programados.
  scope: "owner",
  supersede: "append",
});
