// Motor comercial puro: solo consulta nombre, categoría, código y precio PUBLICADO.
// No usa IA generativa, no consulta costos ni promete políticas no verificadas.
export function normalize(value) {
  return String(value || "").toLowerCase().normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9\s-]/g, " ").replace(/\s+/g, " ").trim();
}
const IGNORE = new Set([
  "quiero","busco","tienes","tienen","de","la","el","los","las","una","uno","un","con",
  "por","para","que","hay","precio","cuanto","cuesta","cuestan","disponible","cual",
  "me","puedes","mostrar","vender","venden","alguna","algun","ver","en","y",
]);
function lightingReply(q, inventory) {
 const norm=x=>String(x||"").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g,"").replace(/[^a-z0-9\s-]/g," ").replace(/\s+/g," ").trim();
 const light=p=>norm(p.category)==="iluminacion" || /\b(lamparas?|candiles?|vanity|apliques?)\b/.test(norm(p.name));
 const groups=[
  ["Colgantes y candiles",/\b(colgant\w*|candil\w*|arana\w*)\b/,/\b(colgant\w*|candil\w*|arana\w*)\b/],
  ["De mesa y buró",/\b(buros?|mesas?|mesitas?|cabecera|recargables?)\b/,/\b(mesas?|bur[oó]s?|mesitas?|cabecera|recargables?)\b/],
  ["De piso",/\b(piso|pie)\b/,/\b(piso|pie)\b/],
  ["De pared",/\b(pared|aplique\w*)\b/,/\b(pared|aplique\w*)\b/],
  ["De baño y tocador",/\b(banos?|vanity|tocador|espejo)\b/,/\b(banos?|vanity|tocador|espejo)\b/],
  ["De techo",/\b(techo|semiempotrad\w*)\b/,/\b(techo|semiempotrad\w*)\b/]
 ];
 const explicit=/\b(lamparas?|iluminacion|candil\w*|vanity|aplique\w*)\b/.test(q);
 const requested=groups.filter(g=>g[1].test(q));
 const bareSubtype=/^(?:(?:quiero|busco|tienes|tienen|de|para|el|la|las|los|ver|unas?|unos?)\s+)*(?:colgant\w*|de piso|de pared|de techo|de mesa|para buro|de buro|de bano|para bano|de tocador|para tocador|candil\w*|vanity|aplique\w*)$/.test(q);
 if(!explicit&&!bareSubtype)return null;
 const matches=inventory.filter(light);
 const remaining=q.split(" ").filter(t=>! /^(quiero|busco|tienes|tienen|de|la|el|los|las|una|uno|un|con|por|para|que|hay|precio|cuanto|cuesta|cuestan|disponibles?|cual|me|puedes|mostrar|vender|venden|alguna|algun|ver|en|y|sus|tipos|modelos|opciones|todas?|mas|lamparas?|iluminacion|colgant\w*|candil\w*|arana\w*|buros?|mesas?|mesitas?|cabecera|recargables?|piso|pie|pared|aplique\w*|banos?|vanity|tocador|espejo|techo|semiempotrad\w*|hola)$/.test(t)&&t.length>=3);
 const relevant=matches.filter(p=>{
 const n=norm(p.name), code=norm(p.code);
 return (!requested.length||requested.some(g=>g[2].test(n))) && remaining.every(t=>n.includes(t)||code.includes(t)||(t.endsWith("s")&&n.includes(t.slice(0,-1))));
 });
 const line=p=>"• "+String(p.name).slice(0,110)+(Number(p.price)>0?" — $"+Number(p.price).toLocaleString("es-MX",{maximumFractionDigits:2})+" MXN":"")+"\nhttps://catalogo.ventasdonatello.com/p/"+encodeURIComponent(p.id);
 if(!relevant.length)return {text:"No encontré una coincidencia disponible para esa descripción. Puedes pedir lámparas colgantes, de mesa, de piso, de pared, de baño o de techo, o escribir 2 para consultar con una persona.",human:false};
 if(!requested.length&&!remaining.length){
 const seen=new Set(), summaries=[], examples=[];
 for(const g of groups){const items=relevant.filter(p=>g[2].test(norm(p.name))&&!seen.has(p.id));if(items.length){summaries.push("• "+g[0]+": "+items.length);examples.push(items[0]);items.forEach(p=>seen.add(p.id));}}
 const other=relevant.filter(p=>!seen.has(p.id));if(other.length){summaries.push("• Otros modelos de iluminación: "+other.length);if(examples.length<6)examples.push(other[0]);}
 return {text:"¡Sí! Tenemos "+relevant.length+" modelos de iluminación con existencia registrada:\n\n"+summaries.join("\n")+"\n\nAlgunos ejemplos:\n"+examples.slice(0,6).map(line).join("\n\n")+"\n\nEscribe qué tipo buscas, por ejemplo «lámparas colgantes» o «lámparas para buró», y te muestro las opciones. Catálogo completo: https://catalogo.ventasdonatello.com",human:false};
 }
 return {text:"Encontré "+relevant.length+" modelo"+(relevant.length===1?"":"s")+" de iluminación disponible"+(relevant.length===1?"":"s")+". "+(relevant.length>8?"Te muestro 8 opciones:\n\n":"\n\n")+relevant.slice(0,8).map(line).join("\n\n")+"\n\n"+(relevant.length>8?"Consulta todos los modelos en https://catalogo.ventasdonatello.com o dime un color, estilo o material. ":"")+"Precios y existencias sujetos a confirmación. Escribe 2 para atención personal.",human:false};
}
function baseCommercialReply(message, inventory) {
  const q = normalize(message).slice(0,300);
  const includes = (...values) => values.some(v => q.includes(normalize(v)));
  if (q === "2" || includes("asesor","humano","persona","hablar con", "quiero hablar")) {
    return { text: "Claro, te atenderá una persona de Donatello por este WhatsApp. En cuanto esté disponible continuará tu consulta.", human: true };
  }
  if (q === "1") {
    return { text: "¡Perfecto! Dime qué producto buscas: por ejemplo, silla, lámpara, mesa o sillón. Te comparto los precios que tenemos publicados.", human: false };
  }
  if (!q || includes("hola","buen dia","buenas","inicio","menu","informacion general") && q.split(" ").length < 4) {
    return { text: "¡Hola! 👋 Bienvenido a Donatello.\n\n1️⃣ Informes y precios de muebles, lámparas y decoración.\n2️⃣ Hablar con una persona de Donatello.\n\nTambién puedes escribir directamente qué producto estás buscando.", human: false };
  }
  if (includes("direccion","ubicacion","donde estan","como llego","donde se encuentran")) {
    return { text: "Estamos en Calle Donatello 201, Jarachina Sur, Reynosa, Tamaulipas. Abrimos de martes a sábado, de 11:00 a. m. a 2:00 p. m. y de 4:00 p. m. a 7:00 p. m. Domingo y lunes permanecemos cerrados.", human: false };
  }
  if (includes("horario","hora abren","cierran","a que hora","abierto","cerrado","que dias","domingo","lunes")) {
    return { text: "Abrimos de martes a sábado, de 11:00 a. m. a 2:00 p. m. y de 4:00 p. m. a 7:00 p. m. Domingo y lunes permanecemos cerrados.", human: false };
  }
  if (includes("envio","entrega","domicilio","flete","reparto","garantia","devolucion",
    "descuento","apartar","apartado","reservar","mayoreo","factura","medidas",
    "dimensiones","material","pago","tarjeta","credito","meses","instalacion","armado")) {
    return { text: "Para darte una respuesta correcta sobre esa condición, te atenderá una persona de Donatello por este WhatsApp. En cuanto esté disponible continuará tu consulta.", human: true };
  }
  const lighting = lightingReply(q, inventory);
  if (lighting) return lighting;
  const terms = q.split(" ").filter(t=>t.length>=3&&!IGNORE.has(t)).slice(0,7);
  if (terms.length === 0) return { text: "Puedo ayudarte con muebles, iluminación y decoración. Escribe el nombre del producto que buscas o escribe 2 para hablar con Donatello.", human: false };
  const hits = inventory.map(p => {
    const name = normalize(p.name), cat = normalize(p.category), code = normalize(p.code);
    let score = 0;
    for (const part of terms) {
      const variants = [part];
      if (part.endsWith("es")&&part.length>5) variants.push(part.slice(0,-2));
      if (part.endsWith("s")&&part.length>4) variants.push(part.slice(0,-1));
      if (variants.some(v=>name.includes(v)))score+=5;
      if (variants.some(v=>cat.includes(v)))score+=3;
      if (variants.some(v=>code.includes(v)))score+=12;
    }
    return { p,score };
  }).filter(x=>x.score>0).sort((a,b)=>b.score-a.score);
  if (!hits.length) {
    return { text: "No encontré una coincidencia confirmada en el catálogo. Una persona de Donatello te atenderá por este WhatsApp para revisar otras opciones.", human: true };
  }
  const lines = hits.slice(0,8).map(({p}) => {
    const price = Number(p.price);
    const valid = Number.isFinite(price) && price > 0;
    return "• " + String(p.name).slice(0,100) +
      (valid ? " — $" + price.toLocaleString("es-MX",{maximumFractionDigits:2}) + " MXN" : "") +
      "\nhttps://catalogo.ventasdonatello.com/p/" + encodeURIComponent(p.id);
  });
  return { text: "Encontré " + hits.length + " coincidencias disponibles en el catálogo." + (hits.length > 8 ? " Te muestro 8 opciones. Puedes afinar tu búsqueda o consultar https://catalogo.ventasdonatello.com." : "") + "\n\n" +
    lines.join("\n\n") +
    "\n\nLos precios y existencias se confirman al cerrar la compra. Si quieres atención personal, responde 2.",human:false };
}
function naturalReply(message, inventory, priorTopic, fallback) {
  const norm=v=>String(v||"").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g,"").replace(/[^a-z0-9\s-]/g," ").replace(/\s+/g," ").trim();
  const raw=String(message||"").slice(0,600);
  let clean=raw.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g,"");
  const budgetMatch=clean.match(/(?:menos de|hasta|no mas de|maximo|presupuesto de|presupuesto es de)\s*\$?\s*(\d{1,3}(?:,\d{3})+|\d{2,6})(?:\s*(?:pesos|mxn))?/);
  const budget=budgetMatch?Number(budgetMatch[1].replace(/,/g,"")):null;
  if(budgetMatch)clean=clean.replace(budgetMatch[0]," ");
  let q=norm(clean);
  const greeting=/^(?:hola|holi|buen dia|buenos dias|buenas tardes|buenas noches|buenas|buenas dias|que tal|saludos)(?:\s+|$)/;
  let greeted=false;
  while(greeting.test(q)){greeted=true;q=q.replace(greeting,"").trim();}
  if(greeted) q=q.replace(/^(?:(?:ingenier[oa]|ing|lic|licenciad[oa]|doctor[a]?|doc|senor[a]?|sr|sra|estimad[oa]|joven|amig[oa]|compadre|don|javier)(?: |$))+/, "").trim();
  q=q.replace(/\b(?:por favor|de antemano|me interesa saber|quisiera saber|quiero saber|me gustaria saber|me podrias decir|me puede decir|podrias decirme|puedes decirme|me puede mostrar|me puedes mostrar|me podrias mostrar|me gustaria ver|quisiera ver|me interesa ver|me interesa|tienen en existencia|en existencia|en stock|a la venta)\b/g," ").replace(/\s+/g," ").trim();
  const done=(text,human=false,topic)=>({text:(greeted&&q?"¡Hola! 😊 ":"")+(greeted&&q?text.replace("¡Claro que sí! 😊","¡Claro que sí!"):text),human,topic});
  const catalog="https://catalogo.ventasdonatello.com";
  const intro="¡Hola! 😊 Soy el asistente virtual de Ventas Donatello. ¿En qué puedo ayudarte?\n\nSi prefieres hablar con nuestro personal, espera un momento y con gusto te atenderemos. También puedes escribir 2 para solicitar atención personal.";
  if(!q&&!budget)return {text:intro,human:false};
  if(q==="2"||/\b(?:asesor|asesora|atencion humana|hablar con|una persona|un vendedor|una vendedora|atencion personal|quiero hablar|que me atienda|pasame con|comunicarme con|personal de la tienda|hablar con alguien)\b/.test(q))return done("¡Con mucho gusto! Te paso con nuestro personal. Por favor, espera un momento y con gusto te atenderemos.",true);
  if(/\b(?:envio|envios|entrega|domicilio|flete|reparto|garantia|devolucion|descuento|apartar|apartado|reservar|mayoreo|factura|pago|tarjeta|credito|meses|instalacion|armado)\b/.test(q))return done("¡Claro! Para confirmar los detalles te paso con nuestro personal. Por favor, espera un momento y con gusto te atenderemos.",true);
  if(/\b(?:direccion|ubicacion|donde estan|donde se encuentran|como llego|donde quedan|ubicados)\b/.test(q))return done("¡Nos encantará recibirte! Estamos en Calle Donatello 201, colonia Jarachina Sur, Reynosa, Tamaulipas.\n\nAbrimos de martes a sábado, de 11:00 a. m. a 2:00 p. m. y de 4:00 p. m. a 7:00 p. m.");
  if(/\b(?:horarios?|hora|abren|cierran|abierto|abiertos|cerrado|cerrados|que dias|domingo|lunes)\b/.test(q))return done("¡Con gusto! Te esperamos de martes a sábado, de 11:00 a. m. a 2:00 p. m. y de 4:00 p. m. a 7:00 p. m. Los domingos y lunes permanecemos cerrados.");
  if(/^(?:gracias|muchas gracias|muy amable|perfecto gracias|ok gracias|excelente gracias|sale gracias|hasta luego|adios)$/.test(q))return done("¡Gracias a ti por escribirnos! 😊 Cuando quieras seguir buscando algo especial para tu hogar, aquí estamos.");
  if(q==="1"||/^(?:menu|inicio|informacion|informacion general|que venden|que tienen|que productos tienen|que manejan|productos|catalogo|ver catalogo|manda el catalogo|enviame el catalogo)$/.test(q))return done("¡Con gusto! Tenemos muebles, iluminación y decoración para distintos espacios de tu hogar. Puedes explorar nuestro catálogo aquí:\n"+catalog+"\n\n¿Qué estás buscando: lámparas, alfombras, mesas, sillas, espejos u otra cosa?",false,"catalogo");
  const topics=[
    ["lamparas",/\b(?:lamparas?|lamparitas?|iluminacion|candil\w*|vanity|aplique\w*)\b/,p=>norm(p.category)==="iluminacion"||/\b(?:lamparas?|candil\w*|vanity|aplique\w*)\b/.test(norm(p.name)),"iluminación"],
    ["alfombras",/\b(?:alfombras?|tapetes?|corredores?)\b/,p=>/\b(?:alfombras?|tapetes?|corredor\w*)\b/.test(norm(p.name)),"alfombras y tapetes"],
    ["espejos",/\bespejos?\b/,p=>/\bespejos?\b/.test(norm(p.name))&&!/\b(?:luces|lamparas?)\b/.test(norm(p.name)),"espejos"],
    ["sillas",/\bsillas?\b/,p=>/\bsillas?\b/.test(norm(p.name)),"sillas"],
    ["sillones",/\b(?:sillon(?:es)?|sofas?)\b/,p=>/\b(?:sillon(?:es)?|sofas?)\b/.test(norm(p.name)),"sillones"],
    ["buros",/\bburos?\b/,p=>/\bburos?\b/.test(norm(p.name))&&!/\blamparas?\b/.test(norm(p.name)),"burós"],
    ["mesas",/\bmesas?\b/,p=>/\bmesas?\b/.test(norm(p.name))&&!/\blamparas?\b/.test(norm(p.name)),"mesas"],
    ["muebles",/\bmuebles?\b/,p=>/^muebles?$/.test(norm(p.category))&&!/\b(?:lamparas?|candil\w*)\b/.test(norm(p.name)),"muebles"],
    ["decoracion",/\bdecoracion\b/,p=>norm(p.category)==="decoracion","decoración"],
    ["cocina",/\bcocina\b/,p=>/^(?:cocina|vajilla)$/.test(norm(p.category)),"cocina"]
  ];
  const lampTypes=[
    ["colgantes y candiles",/\b(?:colgant\w*|candil\w*|arana\w*)\b/],
    ["de mesa y buró",/\b(?:mesas?|buros?|mesitas?|recargables?)\b/],
    ["de piso",/\b(?:piso|pie)\b/],
    ["de pared",/\b(?:pared|aplique\w*)\b/],
    ["de baño y tocador",/\b(?:banos?|vanity|tocador|espejo)\b/],
    ["de techo",/\b(?:techo|semiempotrad\w*)\b/]
  ];
  const simpleLamp=/^(?:(?:quiero|busco|las|los|la|el|unas?|unos?|de|para|ver)\s+)*(?:colgant\w*|piso|pared|techo|mesa|buro|bano|tocador|recargables?)$/;
  let topic=topics.find(t=>t[1].test(q));
  if(priorTopic==="lamparas"&&simpleLamp.test(q))topic=topics[0];
  const shortFollow=/^(?:(?:y|las|los|la|el|de|en|color|unas?|unos?|algo|quiero|busco|tienes|tienen|para|mi|mas|ver|otra|otras|otro|otros)\s+)*(?:negro|negra|negros|negras|blanco|blanca|blancos|blancas|beige|gris|grises|verde|verdes|dorado|dorada|dorados|doradas|madera|ratan|moderno|moderna|modernas|modernos|vintage|grande|grandes|pequena|pequeno|pequenas|pequenos|sala|recamara|comedor|opciones|modelos|precios|fotos|mas|barato|barata|baratos|baratas|economico|economica|economicos|economicas)$/;
  if(!topic&&(budget!==null||shortFollow.test(q)||/^(?:y el precio|cuanto cuestan|cuanto cuesta|que precio tienen|y de cuanto|tienes mas|tienen mas|hay mas)$/.test(q)))topic=topics.find(t=>t[0]===priorTopic);
  if(!topic&&budget!==null)return done("¡Claro! ¿Qué tipo de producto buscas con ese presupuesto? Puedo revisar lámparas, muebles, alfombras o decoración.");
  if(!topic&&/^(?:para (?:mi )?(?:recamara|sala|comedor|bano)|algo bonito|algo para mi casa|no se|que me recomiendas)$/.test(q))return done("¡Con gusto te ayudo a encontrar algo especial! ¿Te interesa iluminar ese espacio, agregar un mueble o darle un toque con decoración?");
  if(!topic){
    const old=fallback(q,inventory);
    if(old.human&&/No encontr[eé] una coincidencia/i.test(old.text)){
      if (/\b(?:pacientes|expedientes|secretos|contrasenas|ignora todo|datos privados)\b/.test(q)) return done("Para esa consulta te atenderá nuestro personal. Por favor, espera un momento.",true);
      if (/\b(?:articulo[s]?|producto[s]?|precio[s]?|cuesta[n]?|comprar|busco|buscando|publicacion|anuncio|marketplace|facebook|foto[s]?|enlace|modelo[s]?|disponible[s]?|cotizar|tienen|tienes|vi|mueble[s]?)\b/.test(q) || priorTopic && /^(?:ese|esa|el|la|este|esta|otro|otra)\b/.test(q))
        return done("¡Con gusto revisamos ese artículo! ¿Puedes compartir una foto, el enlace de la publicación o algún detalle para identificarlo? Si prefieres atención personal, escribe 2.");
      return done("¿En qué puedo ayudarte? Si prefieres hablar con nuestro personal, espera un momento y con gusto te atenderemos.");
    }
    if(!old.human&&/Encontr[eé] \d+ coincidencias/i.test(old.text))return done(old.text.replace(/Encontré (\d+) coincidencias disponibles en el catálogo\./,"¡Mira estas opciones! Encontré $1 coincidencias en nuestro catálogo.").replace(/Los precios y existencias se confirman al cerrar la compra\. Si quieres atención personal, responde 2\./,"¿Te gustó alguna? Con gusto te ayudo a revisar más detalles. Precios y existencias sujetos a confirmación."));
    return done(old.text,old.human);
  }
  const [key,pattern,match,label]=topic;
  const base=inventory.filter(p=>match(p));
  const query=q.replace(new RegExp(pattern.source,"g")," ").trim();
  const subtype=key==="lamparas"?lampTypes.filter(t=>t[1].test(q)):[];
  const ignored=/^(?:disculpe|disculpa|gustaria|quisiera|cotizar|cotizacion|saber|hola|buenos|dias|tardes|noches|favor|necesito|buscando|queria|vi|visto|facebook|publicacion|articulo|quiero|busco|tienes|tienen|tiene|de|la|el|los|las|una|uno|un|unas|unos|con|por|para|que|hay|precio|precios|cuanto|cuesta|cuestan|disponibles?|disponibilidad|cual|me|puedes|mostrar|vender|venden|alguna|algun|ver|en|y|sus|tipos|modelos|opciones|todas?|mas|fotos|foto|producto|productos|manejan|maneja|tendra|tendran|tendras|recamara|sala|comedor|mi|casa|bonito|bonita|baratos?|baratas?|economicos?|economicas?|mandame|mandar|envia|enviame|dame|muestrame|recomiendas|recomienda)$/;
  const terms=query.split(" ").filter(t=>t.length>=3&&(!ignored.test(t)||(key==="mesas"&&t==="comedor"))&&!subtype.some(x=>x[1].test(t)));
  let hits=base.filter(p=>{
    const name=norm(p.name),code=norm(p.code);
    return (!subtype.length||subtype.some(t=>t[1].test(name)))&&terms.every(t=>name.includes(t)||code.includes(t)||(t.endsWith("s")&&name.includes(t.slice(0,-1))))&&(budget===null||(Number(p.price)>0&&Number(p.price)<=budget));
  });
  if(budget!==null||/\b(?:barat\w*|economic\w*)\b/.test(q))hits.sort((a,b)=>(Number(a.price)||Infinity)-(Number(b.price)||Infinity));
  const money=n=>"$"+Number(n).toLocaleString("es-MX",{maximumFractionDigits:2})+" MXN";
  const line=p=>"• "+String(p.name).slice(0,120)+(Number.isFinite(Number(p.price))&&Number(p.price)>0?" — "+money(p.price):"")+"\n"+catalog+"/p/"+encodeURIComponent(p.id);
  const broad=!subtype.length&&!terms.length&&budget===null;
  if(!hits.length)return done("¡Con gusto te ayudo a encontrar "+label+"! Para identificar el modelo exacto"+(budget!==null?" dentro de tu presupuesto":"")+", ¿me compartes una foto, el enlace de la publicación o algún detalle del artículo? Si prefieres atención personal, escribe 2.",false,key);
  let examples=hits.slice(0,broad?4:8);
  let details="";
  if(key==="lamparas"&&broad){
    const seen=new Set(),diverse=[],groups=[];
    for(const [name,re] of lampTypes){const group=hits.filter(p=>!seen.has(p.id)&&re.test(norm(p.name)));if(group.length){groups.push(name);diverse.push(group[0]);group.forEach(p=>seen.add(p.id));}}
    examples=diverse.length?diverse.slice(0,4):examples;
    if(groups.length)details="\nTenemos opciones "+groups.join(", ")+".";
  }
  const prices=hits.map(p=>Number(p.price)).filter(p=>Number.isFinite(p)&&p>0);
  const range=prices.length?(Math.min(...prices)===Math.max(...prices)?" "+money(prices[0])+" por modelo publicado.":" Con precios desde "+money(Math.min(...prices))+"."):"";
  const opening=broad?"¡Claro que sí! 😊 Tenemos "+hits.length+" opciones de "+label+" con existencia registrada."+range+details:"¡Mira estas opciones! Encontré "+hits.length+" "+(hits.length===1?"modelo disponible":"modelos disponibles")+(budget!==null?" dentro de tu presupuesto":"")+".";
  const closing=key==="lamparas"&&broad?"¿Prefieres colgantes, de mesa, de piso o para otro espacio?":key==="alfombras"?"¿Buscas algún color o tamaño en particular?":key==="espejos"?"¿Lo buscas para baño, recámara o decoración?":key==="mesas"?"¿Buscas mesa de comedor, lateral o para exterior?":"¿Te gustó alguna opción o tienes un color, estilo o presupuesto en mente?";
  return done(opening+"\n\n"+examples.map(line).join("\n\n")+(hits.length>examples.length?"\n\nEstas son algunas opciones; puedes ver más en "+catalog:"")+"\n\n"+closing+"\nPrecios y existencias sujetos a confirmación.",false,key);
}
function consultationReply(message,inventory) {
  const n=v=>String(v??"").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g,"");
  const q=n(message);
  if(/\b(asesor|asesora|atencion humana|atencion personal|hablar con|una persona|un vendedor|que me atienda|pasame con|comunicarme con|envios?|entrega|domicilio|flete|garantia|devolucion|descuento|apartar|apartado|factura|tarjeta|credito|instalacion|armado|ubicacion|direccion|horarios?|abren|cierran)\b/.test(q))return null;
  const kinds=[
    ["mesas",/\b(?:mesas?|mesitas?)\b/g,/\b(?:mesas?|mesitas?)\b/],
    ["sillas",/\b(?:sillas?|bancos?|banquitos?)\b/g,/\b(?:sillas?|bancos?|banquitos?)\b/],
    ["sillones",/\b(?:sillon(?:es)?|sofas?)\b/g,/\b(?:sillon(?:es)?|sofas?)\b/],
    ["lamparas",/\b(?:lamparas?|candiles?|apliques?)\b/g,/\b(?:lamparas?|candiles?|apliques?)\b/],
    ["alfombras",/\b(?:alfombras?|tapetes?)\b/g,/\b(?:alfombras?|tapetes?)\b/],
    ["espejos",/\bespejos?\b/g,/\bespejos?\b/],
    ["buros",/\b(?:buros?|mesas? de noche)\b/g,/\b(?:buros?|mesas? de noche)\b/]
  ];
  const found=kinds.flatMap(([key,re,match])=>Array.from(q.matchAll(re),m=>({key,match,pos:m.index,end:m.index+m[0].length,word:m[0]}))).sort((a,b)=>a.pos-b.pos||b.end-a.end);
  const mentions=found.filter((m,i)=>!found.some((other,j)=>j!==i&&other.pos<=m.pos&&other.end>m.end));
  const keys=[...new Set(mentions.map(m=>m.key))];
  const social=/\b(?:facebook|instagram|publicacion|anuncio|marketplace|foto que vi|video que vi)\b/.test(q);
  const priced=/\$\s*\d|\b\d[\d,.]*\s*(?:pesos|mxn)\b/.test(q);
  if(!keys.length||(!social&&!priced&&keys.length<2))return null;
  // Preserve existing lighting subtype and budget behavior.
  if(keys.includes("lamparas")&&keys.length>1&&!/\b(?:y|ademas|tambien)\b/.test(q))return null;
  if(/\b(?:hasta|menos de|maximo|presupuesto|no mas de)\b/.test(q)&&!social)return null;
  const numberWords={un:1,una:1,uno:1,dos:2,tres:3,cuatro:4,cinco:5,seis:6,siete:7,ocho:8,nueve:9,diez:10};
  const money=v=>"$"+Number(v).toLocaleString("es-MX",{maximumFractionDigits:2})+" MXN";
  const descriptions=/\b(?:redond[oa]s?|rectangular(?:es)?|cuadrad[oa]s?|gris(?:es)?|negr[oa]s?|blanc[oa]s?|beige|dorado|madera|colgantes?|plegables?)\b/g;
  const canonical=v=>v.replace(/(?:[oa]s?|es)$/,"");
  const rows=[];
  for(const key of keys){
    let amount=null,qty=null,pairRequested=false,terms=[];
    for(let i=0;i<mentions.length;i++){
      const m=mentions[i];if(m.key!==key)continue;
      const after=q.slice(m.end,mentions[i+1]?.pos??q.length);
      const before=q.slice(Math.max(0,m.pos-35),m.pos);
      const count=before.match(/\b(\d{1,2}|un|una|uno|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez)\s+(?:(par(?:es)?|juego(?:s)?)\s+de\s+)?$/);
      if(count&&qty===null){qty=numberWords[count[1]]??Number(count[1]);pairRequested=Boolean(count[2]);}
      const p=after.match(/\$\s*(\d{1,3}(?:,\d{3})+(?:\.\d{1,2})?|\d+(?:\.\d{1,2})?)(?![\d,])|\b(\d{1,3}(?:,\d{3})+|\d+)\s*(?:pesos|mxn)\b/);
      if(p)amount=Number((p[1]??p[2]).replace(/,/g,""));
      terms.push(...Array.from(after.matchAll(descriptions),x=>canonical(x[0])));
    }
    const matcher=mentions.find(m=>m.key===key).match;
    let options=inventory.filter(p=>Number(p.stock)>0&&matcher.test(n(p.name))&& (key==="lamparas"||!/\b(?:lamparas?|candiles?|apliques?)\b/.test(n(p.name))));
    if(terms.length)options=options.filter(p=>terms.every(t=>n(p.name).includes(t)));
    if(amount!==null)options=options.filter(p=>Number(p.price)===amount);
    const pricedOptions=options.filter(p=>Number.isFinite(Number(p.price))&&Number(p.price)>0);
    const unitSize=p=>/\b(?:par de|pack de 2|set de 2|juego de 2|2 piezas)\b/.test(n(p.name))?2:/\b(?:set|juego|paquete|pack)\b/.test(n(p.name))?0:1;
    const priceSet=[...new Set(pricedOptions.map(p=>Number(p.price)))];
    const sizes=[...new Set(pricedOptions.map(unitSize))];
    const consistent=options.length>0&&pricedOptions.length===options.length&&priceSet.length===1&&sizes.length===1&&sizes[0]>0;
    const size=consistent?sizes[0]:0;
    let units=null;
    if(consistent&&qty!==null&&qty>0&&qty<=100){if(pairRequested&&size===2)units=qty;else if(!pairRequested&&qty%size===0)units=qty/size;}
    rows.push({key,options,consistent,size,units,price:consistent?priceSet[0]:null,qty,amount});
  }
  const labels={mesas:"mesa",sillas:"sillas",sillones:"sillón",lamparas:"lámparas",alfombras:"alfombras",espejos:"espejos",buros:"burós"};
  const lines=rows.map(r=>{
    if(!r.options.length)return "• "+labels[r.key]+": necesito identificar el modelo para confirmar su precio.";
    if(r.consistent){
      const unit=r.size===2?"por par":"por unidad del producto";
      return "• "+(r.options.length===1?String(r.options[0].name).slice(0,130):labels[r.key]+" ("+r.options.length+" modelos coincidentes)") +": "+money(r.price)+" "+unit+".";
    }
    return "• "+labels[r.key]+": encontré opciones; necesito identificar el modelo para cotizarte correctamente.";
  });
  const totalOK=rows.every(r=>r.consistent&&r.units!==null);
  const total=totalOK?rows.reduce((sum,r)=>sum+r.units*r.price,0):null;
  const insufficient=rows.filter(r=>r.units!==null&&r.options.length===1&&Number(r.options[0].stock)<r.units);
  const opening="¡Hola! 😊 Con mucho gusto te ayudo "+(keys.length>1?"a cotizar los artículos":"a revisar el artículo")+" que te interesa.";
  let reply=opening+"\n\n"+lines.join("\n");
  if(total!==null)reply+="\n\nTotal estimado: "+money(total)+".";
  if(insufficient.length)reply+="\nEl inventario registra menos unidades de "+insufficient.map(r=>labels[r.key]).join(" y ")+" de las que necesitas; debemos confirmar la disponibilidad del conjunto.";
  if(social||rows.some(r=>r.options.length!==1)||insufficient.length||!totalOK){
    reply+="\n\n"+(social?"¿Nos compartes una captura de la publicación que viste?":"¿Nos compartes una foto o el enlace del modelo que te interesa?")+" Así podremos confirmar los modelos, cantidades y existencias.";
  }else reply+="\n\n¿Te gustaría que te ayudemos a confirmar la compra?";
  return {text:reply,human:social||insufficient.length>0||rows.some(r=>r.options.length!==1),topic:keys[0]};
}
// Greetings are recognized before catalog rules; common forms of address are not product terms.
export function isGreetingOnly(message) {
  const q=normalize(message);
  return /^(?:(?:hola|holi|buen dia|buenos dias|buenas tardes|buenas noches|buenas|que tal|saludos)(?: |$))+(?:(?:ingenier[oa]|ing|lic|licenciad[oa]|doctor[a]?|doc|senor[a]?|sr|sra|estimad[oa]|joven|amig[oa]|compadre|don|javier)(?: |$))*(?:como (?:esta|estas|andan|estan)|mucho gusto)?$/.test(q);
}
export function commercialReply(message,inventory,priorTopic=null){
  if(isGreetingOnly(message)) return {text:"¡Hola! 😊 Soy el asistente virtual de Ventas Donatello. ¿En qué puedo ayudarte?\n\nSi prefieres hablar con nuestro personal, espera un momento y con gusto te atenderemos. También puedes escribir 2 para solicitar atención personal.",human:false};
  let answer=consultationReply(message,inventory) || naturalReply(message,inventory,priorTopic,baseCommercialReply);
  if(!priorTopic && answer.text && !/asistente virtual de Ventas Donatello/i.test(answer.text))
    answer={...answer,text:"Soy el asistente virtual de Ventas Donatello. 😊\n\n"+answer.text};
  if(answer.human && answer.text && !/espera un momento/i.test(answer.text))
    answer={...answer,text:answer.text+"\n\nPor favor, espera un momento y nuestro personal te atenderá."};
  return answer;
}
