import { createClient } from "npm:@supabase/supabase-js@2";
const PACKS: Record<string,{coins:number;priceEnv:string}> = {
 small:{coins:500,priceEnv:"STRIPE_PRICE_SMALL"},
 medium:{coins:1200,priceEnv:"STRIPE_PRICE_MEDIUM"},
 large:{coins:2800,priceEnv:"STRIPE_PRICE_LARGE"},
};
function hex(b:ArrayBuffer){return [...new Uint8Array(b)].map(x=>x.toString(16).padStart(2,"0")).join("");}
function safeEqual(a:string,b:string){if(a.length!==b.length)return false;let d=0;for(let i=0;i<a.length;i++)d|=a.charCodeAt(i)^b.charCodeAt(i);return d===0;}
async function verify(raw:string,header:string,secret:string){
 const p=header.split(",").map(x=>x.trim()),ts=p.find(x=>x.startsWith("t="))?.slice(2);
 const sigs=p.filter(x=>x.startsWith("v1=")).map(x=>x.slice(3));
 if(!ts||!/^\d+$/.test(ts)||!sigs.length||Math.abs(Date.now()/1000-Number(ts))>300)return false;
 const key=await crypto.subtle.importKey("raw",new TextEncoder().encode(secret),{name:"HMAC",hash:"SHA-256"},false,["sign"]);
 const digest=await crypto.subtle.sign("HMAC",key,new TextEncoder().encode(ts+"."+raw)),expected=hex(digest);
 return sigs.some(s=>safeEqual(s,expected));
}
Deno.serve(async(req:Request)=>{
 if(req.method!=="POST")return new Response("Method not allowed",{status:405});
 try{
  const raw=await req.text(),signature=req.headers.get("stripe-signature")||"";
  const secret=Deno.env.get("STRIPE_WEBHOOK_SECRET")||"",stripe=Deno.env.get("STRIPE_SECRET_KEY")||"";
  if(!secret||!stripe||!(await verify(raw,signature,secret)))return new Response("Invalid Stripe signature",{status:400});
  const event=JSON.parse(raw);
  if(!["checkout.session.completed","checkout.session.async_payment_succeeded"].includes(event.type))return Response.json({received:true});
  const sessionId=event.data?.object?.id;
  if(typeof sessionId!=="string"||!sessionId.startsWith("cs_"))return new Response("Invalid Checkout Session",{status:400});
  const response=await fetch("https://api.stripe.com/v1/checkout/sessions/"+encodeURIComponent(sessionId)+"?expand%5B%5D=line_items.data.price",{headers:{Authorization:"Bearer "+stripe}});
  const session=await response.json();if(!response.ok)throw new Error("Could not verify Checkout Session with Stripe.");
  if(session.payment_status!=="paid"||session.mode!=="payment")return Response.json({received:true,fulfilled:false});
  const accountId=session.metadata?.account_id,packId=session.metadata?.coin_pack,pack=PACKS[String(packId||"")];
  const expected=pack?Deno.env.get(pack.priceEnv):null,items=session.line_items?.data||[],line=items[0];
  if(!pack||!accountId||session.client_reference_id!==accountId||items.length!==1||line.quantity!==1||
    !expected||line.price?.id!==expected||session.currency!=="usd"||!Number.isInteger(session.amount_total)||session.amount_total<1)
    throw new Error("Checkout Session did not match a configured coin pack.");
  const admin=createClient(Deno.env.get("SUPABASE_URL")!,Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,{auth:{persistSession:false}});
  const {data,error}=await admin.rpc("grant_coin_pack",{p_event_id:event.id,p_checkout_session_id:session.id,
    p_account_id:accountId,p_coins:pack.coins,p_amount_total:session.amount_total});
  if(error)throw error;
  return Response.json({received:true,fulfillment:data});
 }catch(e){console.error(e);return new Response("Webhook processing failed",{status:500});}
});
