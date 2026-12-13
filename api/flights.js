// Tripqo backend v3 — gebruikt het modernere prices_for_dates endpoint.
// Token in Vercel Environment Variable (TP_TOKEN).
//
// Aanpak voor MAXIMALE dekking:
//   - Per luchthaven 1 call ZONDER vaste bestemming: API geeft veel goedkoopste routes terug.
//   - We matchen die met onze 143 bestemmingen (alleen tonen wat we kennen).
//   - origin "NL" = alle 5 NL-luchthavens, goedkoopste vertrek per bestemming.
//   - Soepele datum-tolerantie (binnen de maand), want cache heeft niet elke exacte dag.

const MAX_AGE_DAYS = 7; // cache wordt 7 dagen bewaard
const NL_AIRPORTS = ['EIN', 'AMS', 'RTM', 'GRQ', 'MST'];

// Alle bestemmingscodes die in onze database zitten (voor matching)
const KNOWN = ['BCN','LIS','AGP','JTR','DBV','PMI','FAO','IBZ','TFS','VLC','FCO','PRG','VIE','BUD','CPH','EDI','BER','PAR','MAD','FLR','KEF','BGO','INN','GVA','TRD','OPO','MLA','NAP','SPU','NCE','VCE','RAK','HRG','CAI','DXB','AUH','AYT','IST','CFU','RHO','CHQ','ATH','ZRH','AGA','ALG','CCF','LPA','ACE','MJV','RIX','NOC','SCV','RZE','BRQ','DEB','KUN','LUZ','POZ','TZL','ALC','SVQ','FUE','MXP','PSA','VRN','OLB','PMO','SKG','HER','KGS','JMK','ZTH','FNC','SSH','SID','LCA','PUY','ZAD','SZG','BSL','KRK','PRN','RVN','TOS','EVE','LON','GLA','BIO','GRO','GRX','MAH','SPC','KLX','SMI','JKH','EFL','MJT','AOK','JSI','BLQ','BRI','BDS','SUF','CTA','AHO','PDL','BIA','EGC','TLN','MPL','CMF','GNB','CMN','NDR','OUD','TNG','FEZ','RMF','BJV','ADB','PFO','KTT','KAO','SCR','SFT','AMM','TIA','LJU','ORK','DUB','GDN','KTW','WAW','WRO','OTP','CLJ','IAS','SOF','VAR','SKP','BEG','VNO','EVN'];

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  if (req.method === 'OPTIONS') return res.status(200).end();

  const token = process.env.TP_TOKEN;
  if (!token) return res.status(500).json({ error: 'API token niet ingesteld' });

  const origin = (req.query.origin || 'AMS').toUpperCase();
  const budget = parseInt(req.query.budget) || 500;
  // maxdays = hoe ver vooruit de vertrekdatum mag liggen (last-minute focus).
  // Default 60 dagen; frontend stuurt kleiner venster mee (bv. 7 voor "zo snel mogelijk").
  const maxDays = parseInt(req.query.maxdays) || 60;

  var airports = (origin === 'NL') ? NL_AIRPORTS : [origin];
  var now = Date.now();
  var today = new Date(); today.setHours(0,0,0,0);
  var maxAgeMs = MAX_AGE_DAYS * 24 * 60 * 60 * 1000;
  var windowMs = maxDays * 24 * 60 * 60 * 1000;
  var bestPerDest = {};

  try {
    for (var a = 0; a < airports.length; a++) {
      var ap = airports[a];

      // v2/prices/latest geeft de meeste dekking (incl. Eindhoven/budget-airlines).
      // one_way=false = retourprijzen. Geeft goedkoopste recente retours per bestemming.
      var url = 'https://api.travelpayouts.com/v2/prices/latest'
        + '?origin=' + ap
        + '&currency=eur'
        + '&period_type=month'
        + '&one_way=false'
        + '&limit=1000'
        + '&show_to_affiliates=true'
        + '&token=' + token;

      var r = await fetch(url);
      if (!r.ok) continue;
      var data = await r.json();
      if (!data || !data.success || !data.data) continue;

      var rows = data.data;
      for (var i = 0; i < rows.length; i++) {
        var o = rows[i];
        var dest = o.destination;
        if (!dest || KNOWN.indexOf(dest) < 0) continue; // alleen bekende bestemmingen
        var prijs = o.value; // v2/latest gebruikt 'value' voor de prijs
        if (!prijs) continue;
        if (o.actual === false) continue; // alleen nog-geldige prijzen

        // LAST-MINUTE DATUMFILTER: vertrekdatum moet in de toekomst liggen
        // en binnen het gekozen venster (maxDays). Zo tonen we echt binnenkort-deals.
        if (o.depart_date) {
          var dep = new Date(String(o.depart_date).substring(0,10)).getTime();
          if (!isNaN(dep)) {
            if (dep < today.getTime()) continue;          // al vertrokken
            if (dep - today.getTime() > windowMs) continue; // te ver weg
          }
        }

        // versheid (found_at indien aanwezig)
        var ageHours = null;
        if (o.found_at) {
          var fms = new Date(o.found_at).getTime();
          if (!isNaN(fms)) {
            if ((now - fms) > maxAgeMs) continue; // te oud
            ageHours = Math.round((now - fms) / 3600000);
          }
        }

        // budget-marge
        if (prijs > budget * 1.3) continue;

        if (!bestPerDest[dest] || prijs < bestPerDest[dest].price) {
          bestPerDest[dest] = {
            dest: dest,
            price: prijs,
            origin: ap,
            airline: o.airline || null,
            departure: o.depart_date || null,
            returnDate: o.return_date || null,
            ageHours: ageHours
          };
        }
      }
    }

    var results = Object.keys(bestPerDest).map(function(k){ return bestPerDest[k]; });
    results.sort(function(a, b) { return a.price - b.price; });

    return res.status(200).json({
      success: true,
      origin: origin,
      count: results.length,
      maxAgeDays: MAX_AGE_DAYS,
      destinations: results
    });

  } catch (err) {
    return res.status(500).json({ error: 'Fout bij ophalen data', detail: String(err) });
  }
}
