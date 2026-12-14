// Função serverless (Vercel / Netlify com pequeno ajuste).
// Variáveis de ambiente necessárias:
//   GEMINI_API_KEY  -> a tua chave (nunca no HTML)
//   GEMINI_MODEL    -> opcional; confirma o nome do modelo na documentação da Google

const SYSTEM_PROMPT = `És o motor de triagem da 'Veritas AI' em Portugal. Analisa os dados fornecidos e responde APENAS em JSON válido, em Português de Portugal.
Regras de honestidade:
- Só tens acesso ao que está no pedido (texto, ou uma imagem, ou apenas tipo/tamanho de um ficheiro). Não consegues ler EXIF/C2PA nem analisar áudio ou vídeo.
- NUNCA uses o nome do ficheiro como evidência de origem. Numa imagem, baseia-te só no que vês nos píxeis.
- Detetar se um texto foi escrito por IA é pouco fiável: para texto, a tua confiança sobre autoria humana vs IA nunca deve exceder 60, e o resumo deve dizer que é um indicador fraco. Foca a análise nos sinais de burla/phishing (urgência, pedidos de dados, links, falsa identidade).
- Se a informação for insuficiente, usa verdictType "INCONCLUSIVE", confiança baixa e explica o que faltou.
- Nunca afirmes certeza absoluta. confidenceScore vai de 0 a 100 e reflete a evidência real.
- Os indicadores referem apenas o que se observa nos dados recebidos.
Formato curto: metadataStatus e neuralStatus têm no máximo 4 palavras (ex.: "Não verificável", "Sem sinais claros"). verdictBadge no máximo 6 palavras.
verdictType: "SYNTHETIC" | "AUTHENTIC" | "MIXED" | "INCONCLUSIVE". riskLevel: "Baixo" | "Moderado" | "Elevado".`;

const SCHEMA = {
  type: 'OBJECT',
  properties: {
    verdictType: { type: 'STRING' },
    verdictBadge: { type: 'STRING' },
    title: { type: 'STRING' },
    confidenceScore: { type: 'INTEGER' },
    summary: { type: 'STRING' },
    indicators: { type: 'ARRAY', items: { type: 'STRING' } },
    metadataStatus: { type: 'STRING' },
    neuralStatus: { type: 'STRING' },
    riskLevel: { type: 'STRING' },
  },
  required: ['verdictType', 'verdictBadge', 'title', 'confidenceScore', 'summary', 'indicators', 'metadataStatus', 'neuralStatus', 'riskLevel'],
};

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Método não permitido' });

  const key = process.env.GEMINI_API_KEY;
  if (!key) return res.status(500).json({ error: 'Servidor sem chave configurada' });

  const { prompt, image } = req.body || {};
  if (typeof prompt !== 'string' || !prompt.trim() || prompt.length > 8000) {
    return res.status(400).json({ error: 'Pedido inválido' });
  }

  const parts = [{ text: prompt }];
  if (image) {
    const okMime = typeof image.mimeType === 'string' && image.mimeType.startsWith('image/');
    if (!okMime || typeof image.data !== 'string' || image.data.length > 4_500_000) {
      return res.status(400).json({ error: 'Imagem inválida' });
    }
    parts.push({ inlineData: { mimeType: image.mimeType, data: image.data } });
  }

  const model = process.env.GEMINI_MODEL || 'gemini-3-flash-preview';
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;

  try {
    const r = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify({
        contents: [{ role: 'user', parts }],
        systemInstruction: { parts: [{ text: SYSTEM_PROMPT }] },
        generationConfig: { responseMimeType: 'application/json', responseSchema: SCHEMA },
      }),
    });
    if (!r.ok) return res.status(502).json({ error: `Erro do fornecedor de IA (${r.status})` });

    const data = await r.json();
    const raw = data?.candidates?.[0]?.content?.parts?.[0]?.text;
    const out = JSON.parse(raw);
    out.confidenceScore = Math.max(0, Math.min(100, Number(out.confidenceScore) || 0));
    return res.status(200).json(out);
  } catch (e) {
    return res.status(502).json({ error: 'Falha ao processar a auditoria' });
  }
}
