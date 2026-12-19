// hodnotenie odpovedí (ccna aj hasici) cez Gemini – kľúč je v Supabase secrets (GEMINI_API_KEY), nie v appke
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, apikey, content-type', 'Access-Control-Allow-Methods': 'POST, OPTIONS' }
const json = (o: unknown, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { ...CORS, 'Content-Type': 'application/json' } })
let MODEL = Deno.env.get('GEMINI_MODEL') || ''

async function pickModel(key: string) {
  if (MODEL) return MODEL
  const r = await fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=200&key=' + key)
  const L = ((await r.json()).models || []).filter((m: any) => (m.supportedGenerationMethods || []).includes('generateContent') && /flash/.test(m.name) && !/image|tts|live|audio|exp|preview/.test(m.name)).map((m: any) => m.name)
  L.sort((a: string, b: string) => (Number(/lite/.test(b)) - Number(/lite/.test(a))) || b.localeCompare(a, 'en', { numeric: true }))
  MODEL = L.find((n: string) => /latest/.test(n)) || L[0]
  return MODEL
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS })
  try {
    const { app, token, q, a, k, ans } = await req.json()
    if (!token || !q || !ans || String(ans).length > 3000) return json({ error: 'zlé údaje' }, 400)
    // len prihlásení používatelia appky
    // overenie cez tú istú funkciu, ktorú používa appka (nacitaj / ccna_nacitaj)
    const url = Deno.env.get('SUPABASE_URL'), pk = req.headers.get('apikey') || ''
    const u = await fetch(`${url}/rest/v1/rpc/${app === 'zp' ? 'nacitaj' : 'ccna_nacitaj'}`, { method: 'POST', headers: { apikey: pk, 'Content-Type': 'application/json' }, body: JSON.stringify({ p_token: token }) })
    if (!u.ok) return json({ error: 'neprihlásený' }, 401)
    const key = Deno.env.get('GEMINI_API_KEY'); if (!key) return json({ error: 'chýba GEMINI_API_KEY' }, 500)
    const model = await pickModel(key)
    const prompt = `${app === 'zp' ? 'Si skúšajúci na skúške členov hasičských jednotiek (DHZO, ZHZ). Ohodnoť ústnu odpoveď uchádzača po slovensky.' : 'Si učiteľ CCNA. Ohodnoť odpoveď študenta po slovensky. CCNA pojmy nechaj v angličtine.'}\nOtázka: ${q}\nVzorová odpoveď: ${a}\nKľúčové body: ${(k || []).join('; ')}\nOdpoveď študenta: ${ans}\n\nBody: 2 = správne a úplné (stačí podstata, aj inými slovami), 1 = čiastočne alebo s menšou chybou, 0 = nesprávne alebo chýba podstata. Buď spravodlivý, nie extrémne prísny. Vráť JSON {"score":0|1|2,"feedback":"2–3 krátke vety: čo bolo dobre, čo chýba alebo je zle"}.`
    const call = (gc: any) => fetch(`https://generativelanguage.googleapis.com/v1beta/${model}:generateContent?key=${key}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }], generationConfig: { responseMimeType: 'application/json', temperature: 0.2, maxOutputTokens: 400, ...gc } }) })
    // bez "premýšľania" – rýchla odpoveď; ak model túto voľbu nepozná, skúsi sa bez nej
    let r = await call({ thinkingConfig: { thinkingBudget: 0 } })
    if (r.status === 400) r = await call({})
    if (!r.ok) { if (r.status === 404) MODEL = ''; return json({ error: 'gemini ' + r.status }, 502) }
    const j = await r.json(), t = j.candidates[0].content.parts.map((x: any) => x.text || '').join('')
    const v = JSON.parse(t.slice(t.indexOf('{'), t.lastIndexOf('}') + 1))
    return json({ score: Math.max(0, Math.min(2, Math.round(Number(v.score)) || 0)), feedback: String(v.feedback || '').slice(0, 600) })
  } catch (e) { return json({ error: String(e).slice(0, 200) }, 500) }
})
