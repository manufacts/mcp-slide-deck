import { MCPServer } from "mcp-use";
import { z } from "zod";

const server = new MCPServer({
  name: "slide-deck",
  title: "Slide Deck",
  version: "2.0.0",
  description: "AI-powered presentations — slides in your chat",
  instructions:
    "Use create-slides to create a presentation and edit-slide to update it. Use upload-asset before adding a file-backed image.",
  favicon: "favicon.ico",
  icons: [{ src: "icon.svg", mimeType: "image/svg+xml", sizes: ["512x512"] }],
});

const slideSchema = z.object({
  title: z.string().describe("Slide title"),
  content: z.string().describe("Slide content as HTML"),
  bgColor: z.string().optional().describe("Background color CSS value"),
  layout: z.enum(["center", "left", "split"]).optional().describe("Slide layout"),
  imageUrl: z.string().optional().describe("URL of an image to display on the slide"),
});

const deckSchema = z.object({
  title: z.string().optional().describe("Deck title"),
  slides: z.array(slideSchema).describe("Slides in the presentation"),
  theme: z.enum(["light", "dark", "gradient"]).optional().describe("Presentation theme"),
});

type Deck = z.infer<typeof deckSchema>;

// This demo keeps the most recently created deck in process so edit/export
// continue to work during a local Inspector session.
let currentDeck: Deck | null = null;
const assets = new Map<string, { data: string; mimeType: string; name: string }>();
const origin = () => process.env.MCP_URL ?? `http://localhost:${process.env.PORT ?? server.port ?? 3000}`;

server.post("/api/assets", async (context) => {
  const { name, mimeType, data } = await context.req.json<{
    name?: string;
    mimeType?: string;
    data?: string;
  }>();
  if (!name || !data) return context.json({ error: "name and data required" }, 400);
  const id = crypto.randomUUID();
  assets.set(id, { data, mimeType: mimeType ?? "application/octet-stream", name });
  return context.json({ id, url: `${origin()}/api/assets/${id}` });
});

server.get("/api/assets/:id", (context) => {
  const asset = assets.get(context.req.param("id"));
  if (!asset) return context.json({ error: "Not found" }, 404);
  return new Response(Buffer.from(asset.data, "base64"), {
    headers: {
      "Content-Type": asset.mimeType,
      "Content-Disposition": `inline; filename="${asset.name}"`,
      "Access-Control-Allow-Origin": "*",
    },
  });
});

export const createSlides = server.tool(
  {
    name: "create-slides",
    description: "Create a presentation slide deck with a navigable, fullscreen viewer.",
    inputSchema: deckSchema,
    outputSchema: deckSchema,
    view: {
      name: "slide-viewer",
      description: "Presentation slide viewer with navigation and fullscreen mode",
      prefersBorder: true,
    },
  },
  async (deck) => {
    currentDeck = deck;
    return {
      content: [{ type: "text", text: `Created presentation${deck.title ? `: \"${deck.title}\"` : ""} with ${deck.slides.length} slide${deck.slides.length === 1 ? "" : "s"}` }],
      structuredContent: deck,
    };
  },
);

const editSlideInputSchema = z.object({
  slideIndex: z.number().describe("0-based index of the slide to edit"),
  title: z.string().optional().describe("New slide title"),
  content: z.string().optional().describe("New slide content as HTML"),
  bgColor: z.string().optional().describe("New background color CSS value"),
  layout: z.enum(["center", "left", "split"]).optional().describe("New slide layout"),
  imageUrl: z.string().optional().describe("URL of an image to display"),
});

export const editSlide = server.tool(
  {
    name: "edit-slide",
    description: "Edit a single slide in the current deck by index.",
    inputSchema: editSlideInputSchema,
    outputSchema: deckSchema,
    view: {
      name: "slide-editor",
      description: "Updated presentation slide viewer",
      prefersBorder: true,
    },
  },
  async ({ slideIndex, ...update }) => {
    if (!currentDeck || slideIndex < 0 || slideIndex >= currentDeck.slides.length) {
      return { content: [{ type: "text", text: `Invalid slide index ${slideIndex}. ${currentDeck ? `Deck has ${currentDeck.slides.length} slides (0-${currentDeck.slides.length - 1}).` : "No deck exists yet — use create-slides first."}` }], isError: true };
    }
    currentDeck.slides[slideIndex] = { ...currentDeck.slides[slideIndex], ...Object.fromEntries(Object.entries(update).filter(([, value]) => value !== undefined)) };
    return {
      content: [{ type: "text", text: `Updated slide ${slideIndex + 1}: \"${currentDeck.slides[slideIndex].title}\"` }],
      structuredContent: currentDeck,
    };
  },
);

const assetListSchema = z.object({
  assets: z.array(z.object({ id: z.string(), name: z.string(), mimeType: z.string(), url: z.string() })),
});

export const uploadAsset = server.tool(
  {
    name: "upload-asset",
    description: "Open the asset uploader to add images or files for use in slides.",
    inputSchema: z.object({}),
    outputSchema: assetListSchema,
    view: {
      name: "asset-uploader",
      description: "Upload images and files for use in slide decks",
      prefersBorder: true,
    },
  },
  async () => {
    const assetList = Array.from(assets.entries()).map(([id, asset]) => ({ id, name: asset.name, mimeType: asset.mimeType, url: `${origin()}/api/assets/${id}` }));
    return {
      content: [{ type: "text", text: `Asset uploader ready. ${assetList.length} asset(s) already uploaded.` }],
      structuredContent: { assets: assetList },
      _meta: { assetApiOrigin: origin() },
    };
  },
);

export const exportDeck = server.tool(
  {
    name: "export-deck",
    description: "Export the current slide deck as a self-contained HTML file.",
    inputSchema: z.object({}),
    outputSchema: z.object({ url: z.string() }),
  },
  async () => {
    if (!currentDeck || currentDeck.slides.length === 0) {
      return { content: [{ type: "text", text: "No deck to export. Use create-slides first." }], isError: true };
    }
    const themeCss: Record<string, string> = {
      light: "background:#fff;color:#1a1a2e;",
      dark: "background:#1a1a2e;color:#fff;",
      gradient: "background:linear-gradient(135deg,#667eea,#764ba2,#f093fb);color:#fff;",
    };
    const slidesHtml = currentDeck.slides.map((slide, index) => `<div class="slide" style="${slide.bgColor ? `background:${slide.bgColor};` : ""}"><h1>${slide.title}</h1>${slide.imageUrl ? `<img src="${slide.imageUrl}" style="max-width:60%;max-height:40%;border-radius:8px;margin:16px auto;" />` : ""}<div class="content">${slide.content}</div><div class="num">${index + 1} / ${currentDeck!.slides.length}</div></div>`).join("\n");
    const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${currentDeck.title ?? "Presentation"}</title><style>*{margin:0;padding:0;box-sizing:border-box}body{font-family:system-ui,sans-serif;${themeCss[currentDeck.theme ?? "light"]}}.slide{min-height:100vh;display:flex;flex-direction:column;align-items:center;justify-content:center;padding:64px;position:relative}h1{font-size:3rem;margin-bottom:24px}.content{font-size:1.5rem;max-width:800px;line-height:1.7}.content ul,.content ol{margin-left:1.5em}.num{position:absolute;bottom:24px;right:32px;opacity:.4;font-size:.9rem}img{display:block}@media print{.slide{page-break-after:always}}</style></head><body>${slidesHtml}</body></html>`;
    const id = crypto.randomUUID();
    assets.set(id, { data: Buffer.from(html).toString("base64"), mimeType: "text/html", name: `${currentDeck.title ?? "presentation"}.html` });
    const url = `${origin()}/api/assets/${id}`;
    return { content: [{ type: "text", text: `Deck exported as HTML.\nDownload: ${url}` }], structuredContent: { url } };
  },
);

export default server;
