export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  const { text } = req.body;
  if (!text || typeof text !== 'string') return res.status(400).json({ error: 'Missing text field' });

  const ANTHROPIC_API_KEY = process.env.ANTHROPIC_API_KEY;
  if (!ANTHROPIC_API_KEY) return res.status(500).json({ error: 'ANTHROPIC_API_KEY not configured' });

  const EXAMPLE_CONTEXT = `Past complaint examples for calibration:
- The spiciness of Durand's food, The wetness of Canada's snow, The Ramada Inn (in general)
- The cost of the Internet, The wateriness of the ship's lemon drink
- Eric's planning / not knowing what to order, Michelle only having an iPhone
- The low quality of Lido's restaurant and the softness of their toast
- The sogginess of the bread in French Onion Soup, The footwear choices of other diners
- Eric's trousers, The lack of pineapple in the pina colada, American coffee
- Durand's beard / Her ex-husband's beard / Beards in general
- The soft edge on someone else's picture of the moon, The salmon`;

  try {
    const response = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": ANTHROPIC_API_KEY,
        "anthropic-version": "2023-06-01"
      },
      body: JSON.stringify({
        model: "claude-sonnet-4-20250514",
        max_tokens: 1000,
        messages: [{
          role: "user",
          content: `You are a complaint detection system analyzing live transcribed speech.
Identify specific complaints—expressions of dissatisfaction, criticism, grumbling, or negative opinions.

${EXAMPLE_CONTEXT}

The speaker tends to complain about food, people's appearances, service quality, technology, other people's choices, and general decline.

UTTERANCE: "${text}"

Respond ONLY with valid JSON (no markdown, no backticks):
If complaint(s): {"complaints":[{"text":"one pithy sentence","categories":["cat1"]}]}
If none: {"complaints":[]}

Categories (pick ALL that apply):
- Nitpick, Health, Cultural concerns, Traffic, Food, The current generation, Hell in a handbasket

RESPOND ONLY WITH JSON.`
        }]
      })
    });

    const data = await response.json();
    const raw = data.content?.map(b => b.text || "").join("") || "";
    const cleaned = raw.replace(/```json|```/g, "").trim();
    return res.status(200).json(JSON.parse(cleaned));
  } catch (error) {
    return res.status(500).json({ complaints: [], error: error.message });
  }
}
