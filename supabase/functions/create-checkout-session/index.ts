import { createClient } from "npm:@supabase/supabase-js@2";
const PACKS: Record<string,{coins:number;priceEnv:string}> = {
 small:{coins:500,priceEnv:"STRIPE_PRICE_SMALL"},
 medium:{coins:1200,priceEnv:"STRIPE_PRICE_MEDIUM"},
 large:{coins:2800,priceEnv:"STRIPE_PRICE_LARGE"},
};
const cors={"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"authorization, x-client-info, apikey, content-type","Access-Control-Allow-Methods":"POST, OPTIONS"};
Deno.serve(async(req:Request)=>{
 if(req.method==="OPTIONS")return new Response("ok",{headers:cors});
 if(req.method!=="POST")return Response.json({error:"Method not allowed"},{status:405,headers:cors});
 try{
  const {account_token,pack_id}=await req.json();
  const pack=PACKS[String(pack_id||"")];
  if(!pack||typeof account_token!=="string"||!/^[0-9a-f]{64}$/.test(account_token))
   return Response.json({error:"Choose a valid coin pack and sign in."},{status:400,headers:cors});
  const url=Deno.env.get("SUPABASE_URL")!,anon=Deno.env.get("SUPABASE_ANON_KEY")!;
  const stripe=Deno.env.get("STRIPE_SECRET_KEY")!,site=(Deno.env.get("SITE_URL")||"").replace(/\/+$/,"");
  const price=Deno.env.get(pack.priceEnv);
  if(!url||!anon||!stripe||!site||!price)throw new Error("Shop payment configuration is incomplete.");
  const sb=createClient(url,anon,{auth:{persistSession:false}});
  const {data:account,error}=await sb.rpc("shop_account",{p_token:account_token});
  if(error||!account?.account_id)return Response.json({error:"Sign in again before buying coins."},{status:401,headers:cors});
  const form=new URLSearchParams();
  form.set("mode","payment");form.set("line_items[0][price]",price);form.set("line_items[0][quantity]","1");
  form.set("client_reference_id",account.account_id);form.set("metadata[account_id]",account.account_id);
  form.set("metadata[coin_pack]",String(pack_id));form.set("metadata[coins]",String(pack.coins));
  form.set("success_url",site+"/?shop=success");form.set("cancel_url",site+"/?shop=cancel");
  const response=await fetch("https://api.stripe.com/v1/checkout/sessions",{method:"POST",
   headers:{Authorization:"Bearer "+stripe,"Content-Type":"application/x-www-form-urlencoded"},body:form});
  const session=await response.json();
  if(!response.ok||!session.url){console.error("Stripe Checkout creation failed",session);throw new Error("Stripe could not start checkout.");}
  return Response.json({url:session.url},{headers:cors});
 }catch(e){console.error(e);return Response.json({error:e instanceof Error?e.message:"Checkout failed."},{status:500,headers:cors});}
});
