import{j as e}from"./motion-y8YjTmWF.js";import{a as o}from"./charts-B2iCdwyC.js";import{c as S}from"./index-BQ30laQ8.js";function L(){return o.useMemo(()=>new URLSearchParams(window.location.search),[])}function P(n){if(n==null)return"";try{return`KES ${new Intl.NumberFormat("en-KE").format(Number(n))}`}catch{return`KES ${n}`}}function R(n){if(!n)return"";try{return new Date(n).toLocaleDateString(void 0,{year:"numeric",month:"short",day:"numeric"})}catch{return new Date(n).toLocaleDateString()}}function z(n){if(!n||!/^\+?[\d -]+$/.test(String(n).trim()))return"";let s=String(n).replace(/[ +\-]/g,"");return s.startsWith("0")&&(s=s.slice(1)),s.startsWith("254")&&(s=s.slice(3)),/^[17]\d{8}$/.test(s)?`254${s}`:""}function q(){var M;const s=L().get("token"),[l,D]=o.useState(null),[u,v]=o.useState(!0),[c,x]=o.useState(""),[g,X]=o.useState(""),[k,C]=o.useState(!1),[j,b]=o.useState(""),[w,F]=o.useState(""),t=(l==null?void 0:l.plan)||null,E=((l==null?void 0:l.otherPlans)||[]).filter(r=>r._id!==(t==null?void 0:t._id)),N=o.useCallback(async()=>{var r,p,m,h,f,d;v(!0),x(""),b("");try{const a=await S.get("/paylink/info",{params:{token:s}});if(D(a.data),(p=(r=a==null?void 0:a.data)==null?void 0:r.customer)!=null&&p.phone){const i=String(a.data.customer.phone);X(B=>B||i)}}catch(a){x(((h=(m=a==null?void 0:a.response)==null?void 0:m.data)==null?void 0:h.error)||((d=(f=a==null?void 0:a.response)==null?void 0:f.data)==null?void 0:d.message)||(a==null?void 0:a.message)||"Failed to load")}finally{v(!1)}},[s]);o.useEffect(()=>{if(!s){x("Missing token"),v(!1);return}N()},[s,N]);const y=z(g),I=!!(t!=null&&t.price)&&!!y&&!k&&!["Pending","Success","Validated"].includes(w);async function K(){var r,p,m,h,f,d;if(!(!s||!y)){C(!0),b(""),x("");try{const a=await S.post("/paylink/stk",{token:s,phone:y}),i=(r=a==null?void 0:a.data)==null?void 0:r.paymentId;i&&F("Pending"),b(((p=a==null?void 0:a.data)==null?void 0:p.customerMessage)||"Payment request sent. Check your phone to approve."),i&&T(i,s)}catch(a){x(((h=(m=a==null?void 0:a.response)==null?void 0:m.data)==null?void 0:h.error)||((d=(f=a==null?void 0:a.response)==null?void 0:f.data)==null?void 0:d.message)||(a==null?void 0:a.message)||"Failed to initiate payment")}finally{C(!1)}}}const T=o.useCallback(async(r,p)=>{var d;const m=Date.now(),h=120*1e3,f=a=>new Promise(i=>setTimeout(i,a));for(;Date.now()-m<h;){try{const a=await S.get("/paylink/status",{params:{paymentId:r,token:p}}),i=(d=a==null?void 0:a.data)==null?void 0:d.status;if(i&&F(i),i==="Success"||i==="Validated"){b("Payment successful. Thank you!");return}if(i==="Failed"||i==="Reversed"){x("Payment failed. If charged, contact support with M-Pesa code.");return}}catch{}await f(3e3)}b("Still processing. Check with your ISP before trying again.")},[]);function $(r){r.key==="Enter"&&I&&(r.preventDefault(),K())}return e.jsxs("div",{className:"pl2-wrap",children:[e.jsxs("header",{className:"pl2-nav","aria-label":"Brand and security",children:[e.jsxs("div",{className:"brand",children:[e.jsx("span",{className:"logo-dot","aria-hidden":"true"}),e.jsx("strong",{children:"KT‑SwiftBridge"})]}),e.jsxs("div",{className:"secure",children:[e.jsx("span",{className:"lock","aria-hidden":!0,children:"🔒"})," Secure Checkout"]})]}),e.jsxs("section",{className:"pl2-hero","aria-labelledby":"hero-title",children:[e.jsxs("div",{className:"hero-content",children:[e.jsx("h1",{id:"hero-title",children:"Pay your internet in seconds—then get back to what matters."}),e.jsx("p",{className:"hero-sub",children:"Fast STK Push • Bank‑grade security • Instant confirmation"}),e.jsxs("ol",{className:"steps","aria-label":"How it works",children:[e.jsxs("li",{className:"step done",children:[e.jsx("span",{className:"badge",children:"1"})," Enter phone"]}),e.jsxs("li",{className:`step ${k?"active":""}`,children:[e.jsx("span",{className:"badge",children:"2"})," Approve STK"]}),e.jsxs("li",{className:`step ${w?"active":""}`,children:[e.jsx("span",{className:"badge",children:"3"})," Connected"]})]})]}),e.jsx("div",{className:"hero-float","aria-hidden":"true"})]}),e.jsxs("main",{className:"pl2-main",role:"main",children:[e.jsxs("section",{className:"panel pay","aria-labelledby":"pay-title",children:[e.jsx("h2",{id:"pay-title",children:"Complete your payment"}),e.jsx("p",{className:"muted",children:"M‑Pesa STK will pop up on your phone. No fees added."}),u&&e.jsxs("div",{className:"skeleton","aria-busy":!0,children:[e.jsx("div",{className:"sk sk-line w-60"}),e.jsx("div",{className:"sk sk-line w-80"}),e.jsx("div",{className:"sk sk-box"})]}),!u&&c&&e.jsxs("div",{className:"alert error",role:"alert",children:[e.jsx("div",{className:"alert-title",children:"We couldn’t load your link"}),e.jsx("div",{className:"alert-text",children:c}),e.jsx("button",{className:"btn ghost",onClick:N,type:"button",children:"Retry"})]}),!u&&!c&&l&&e.jsxs(e.Fragment,{children:[e.jsx("label",{htmlFor:"phone",className:"label",children:"Pay from phone number"}),e.jsxs("div",{className:"phone-row",children:[e.jsx("div",{className:"prefix",children:"+254"}),e.jsx("input",{id:"phone",className:`input ${g&&!y?"invalid":""}`,value:g.startsWith("+254")?g.replace("+254",""):g,onChange:r=>X(r.target.value),onKeyDown:$,inputMode:"numeric",autoComplete:"tel",placeholder:"7XXXXXXXX"})]}),e.jsx("small",{className:"hint",children:"Safaricom numbers only. You’ll receive an STK prompt to approve."}),g&&!y&&e.jsxs("div",{className:"inline-error",role:"alert",children:["Enter a valid number like ",e.jsx("strong",{children:"07XXXXXXXX"}),"."]}),e.jsx("button",{className:"btn primary",onClick:K,disabled:!I,type:"button","aria-live":"polite",children:k?"Sending…":`Pay ${P(t==null?void 0:t.price)} via M‑Pesa`}),(j||c)&&e.jsx("div",{className:`alert ${j?"ok":"error"}`,role:"status","aria-live":"polite",children:j||c}),w&&!c&&e.jsxs("div",{className:"status-pill","aria-live":"polite",children:["Status: ",w]}),e.jsxs("div",{className:"trust",children:[e.jsx("span",{className:"dot"})," Trusted by growing ISPs • Secured with TLS 1.2+"]})]})]}),e.jsxs("aside",{className:"panel summary","aria-labelledby":"sum-title",children:[e.jsx("h3",{id:"sum-title",children:"Your plan"}),u&&e.jsx("div",{className:"sk sk-box"}),!u&&!c&&l&&e.jsxs(e.Fragment,{children:[e.jsxs("div",{className:"plan",children:[e.jsxs("div",{className:"plan-h",children:[e.jsxs("div",{children:[e.jsx("div",{className:"plan-name",children:t==null?void 0:t.name}),e.jsx("div",{className:"plan-desc",children:t==null?void 0:t.description})]}),e.jsx("div",{className:"plan-price",children:P(t==null?void 0:t.price)})]}),e.jsxs("div",{className:"plan-meta",children:["Expiry: ",e.jsx("strong",{children:R(l.dueAt)})]}),e.jsxs("div",{className:"customer",children:["Customer: ",e.jsx("strong",{children:((M=l.customer)==null?void 0:M.name)||"Customer"})]})]}),!!E.length&&e.jsxs("div",{className:"other",children:[e.jsx("div",{className:"other-h",children:"Other plans"}),e.jsx("div",{className:"other-grid",children:E.map(r=>e.jsxs("div",{className:"other-item",tabIndex:0,children:[e.jsx("div",{className:"nm",children:r.name}),e.jsx("div",{className:"ds",children:r.description}),e.jsx("div",{className:"pr",children:P(r.price)})]},r._id))}),e.jsx("p",{className:"other-note",children:"Want to switch or upgrade? Contact support before paying."})]})]})]})]}),e.jsx("footer",{className:"pl2-footer",children:"Payments are processed securely. Need help? Contact your ISP."}),e.jsx("style",{children:`
      :root{
        --ink:#0a1729; --muted:#63708b; --bg:#f6f9ff; --card:#ffffff;
        --primary:#0B66FF; --primary-2:#7AA2FF; --accent:#F1C40F; --danger:#E11D48; --ok:#127a33;
        --ring:0 0 0 3px rgba(11,102,255,.15);
        --shadow-sm:0 6px 16px rgba(0,0,0,.06);
        --shadow-md:0 12px 32px rgba(0,0,0,.12);
      }
      *{box-sizing:border-box}
      .pl2-wrap{min-height:100svh; display:grid; grid-template-rows:auto auto 1fr auto; background:var(--bg); color:var(--ink); font-family:"Inter", system-ui, -apple-system, Segoe UI, Roboto, sans-serif}

      /* Top bar */
      .pl2-nav{position:sticky;top:0;z-index:10; display:flex;justify-content:space-between;align-items:center; padding:14px 2.5%; background:var(--card); border-bottom:1px solid #e9eef7}
      .brand{display:flex;align-items:center;gap:10px;font-weight:800}
      .logo-dot{width:10px;height:10px;border-radius:50%;background:linear-gradient(135deg,var(--primary),var(--primary-2)); box-shadow:0 0 0 6px rgba(11,102,255,.08)}
      .secure{font-weight:700;color:#2d3b53}

      /* Hero */
      .pl2-hero{position:relative; padding:26px 2.5%;}
      .hero-content{max-width:1100px;margin:0 auto; background:linear-gradient(180deg,#ffffff,#f9fbff); border:1px solid #e9eef7;border-radius:16px; padding:18px; box-shadow:var(--shadow-sm); position:relative; overflow:hidden}
      .hero-float{position:absolute; inset:0; background: radial-gradient(420px 120px at 110% 110%, rgba(241,196,15,.12), transparent 60%), radial-gradient(520px 160px at -10% -10%, rgba(11,102,255,.12), transparent 60%); pointer-events:none}
      .pl2-hero h1{margin:0 0 6px; font-size:clamp(1.4rem,4vw,1.9rem); font-weight:900; color:#0b2545}
      .hero-sub{margin:0 0 10px; color:#2b3749; font-weight:600}
      .steps{list-style:none; display:flex; gap:12px; padding:0; margin:6px 0 0}
      .step{display:flex;align-items:center;gap:8px; color:#415674; font-weight:700}
      .step .badge{display:inline-grid;place-items:center; width:22px;height:22px;border-radius:999px; background:#eef2ff; border:1px solid #dfe6fb; font-size:.85rem}
      .step.active .badge{background:#e8f0ff; border-color:#cfe0ff}
      .step.done .badge{background:#d1fae5; border-color:#a7f3d0}

      /* Main grid */
      .pl2-main{max-width:1100px; width:100%; margin:0 auto; padding:8px 2.5% 36px; display:grid; gap:16px; grid-template-columns:1fr 1fr}
      .panel{background:var(--card); border:1px solid #e9eef7; border-radius:18px; padding:18px; box-shadow:var(--shadow-sm); position:relative; overflow:hidden}
      .panel h2, .panel h3{margin:0 0 6px; font-weight:900; color:#0b2545}
      .muted{color:var(--muted)}

      /* Pay panel */
      .label{display:block; font-weight:800; margin:10px 0 8px}
      .phone-row{display:flex; align-items:stretch; gap:0}
      .prefix{display:grid;place-items:center; padding:0 10px; background:#f0f4ff; border:1px solid #dfe6fb; border-right:none; border-radius:12px 0 0 12px; color:#254071; font-weight:800}
      .input{flex:1; padding:12px 12px; border:1px solid #dfe6fb; border-radius:0 12px 12px 0; outline:none; font:inherit; background:#fff; transition:border .15s, box-shadow .15s}
      .input:focus{box-shadow:var(--ring); border-color:#b7caff}
      .input.invalid{border-color:#ef4444; box-shadow:0 0 0 3px rgba(239,68,68,.15)}
      .hint{color:#63708b; display:block; margin:6px 0 0}
      .inline-error{margin-top:6px; color:#b91c1c; font-weight:700}

      .btn{display:inline-flex; align-items:center; justify-content:center; gap:10px; padding:12px 16px; border-radius:12px; border:1px solid #cfe0ff; background:#fff; font-weight:900; cursor:pointer; transition:.2s ease transform, .2s ease filter, .2s ease background}
      .btn:hover{transform:translateY(-1px)}
      .btn:disabled{opacity:.65; cursor:not-allowed; transform:none}
      .btn.primary{background:linear-gradient(135deg, var(--primary), #0b43b5); color:#fff; border:none; box-shadow:var(--shadow-md)}
      .btn.ghost{background:#fff}

      .alert{margin-top:10px; padding:10px 12px; border-radius:12px; border:1px solid #e5e7eb; font-weight:700}
      .alert.ok{border-color:#bbf7d0; background:#ecfdf5; color:var(--ok)}
      .alert.error{border-color:#fecdd3; background:#fff1f2; color:#b91c1c}
      .alert-title{font-weight:900}
      .alert-text{font-weight:600}
      .status-pill{display:inline-block; margin-top:8px; padding:6px 10px; border-radius:999px; background:#eef2ff; border:1px solid #dfe6fb; color:#254071; font-weight:800}

      .trust{margin-top:14px; color:#3a4a62; font-weight:700; display:flex; align-items:center; gap:8px}
      .dot{width:8px;height:8px;border-radius:50%;background:#22c55e;display:inline-block}

      /* Summary panel */
      .plan{border:1px solid #e9eef7; border-radius:14px; padding:14px; background:linear-gradient(180deg,#ffffff,#fbfcff)}
      .plan-h{display:flex; align-items:flex-start; justify-content:space-between; gap:12px}
      .plan-name{font-weight:900; color:#0b2545}
      .plan-desc{color:#2b3749}
      .plan-price{font-weight:900; color:#0b2545; white-space:nowrap}
      .plan-meta{margin-top:6px; color:#445675}
      .customer{margin-top:6px; color:#2b3749}

      .other{margin-top:16px}
      .other-h{font-weight:900; color:#0b2545}
      .other-grid{display:grid; grid-template-columns: repeat(auto-fit,minmax(220px,1fr)); gap:12px; margin-top:10px}
      .other-item{background:#fff; border:1px solid #eef1f6; border-radius:12px; padding:12px; box-shadow:0 6px 16px rgba(0,0,0,.05); transition:.2s ease transform, .2s ease box-shadow}
      .other-item:hover{transform:translateY(-3px); box-shadow:0 14px 36px rgba(0,0,0,.12)}
      .nm{font-weight:900; color:#0b2545}
      .ds{color:#2b3749; margin:4px 0}
      .pr{font-weight:900; color:#0b2545}
      .other-note{color:#5a6a84; margin-top:8px}

      /* Skeletons */
      .skeleton{display:grid; gap:10px}
      .sk{position:relative; overflow:hidden; border-radius:10px; background:#eef2f7}
      .sk-line{height:14px}
      .sk-line.w-60{width:60%}
      .sk-line.w-80{width:80%}
      .sk-box{height:84px}
      .sk::after{content:""; position:absolute; inset:0; background:linear-gradient(90deg, transparent, rgba(255,255,255,.6), transparent); transform:translateX(-100%); animation:shimmer 1.2s infinite}
      @keyframes shimmer{to{transform:translateX(100%)}}

      /* Footer */
      .pl2-footer{text-align:center; color:#556274; padding:18px 2.5%; border-top:1px solid #e9eef7}

      /* Responsive */
      @media (max-width: 900px){ .pl2-main{grid-template-columns:1fr} }
      @media (max-width: 640px){ .pl2-hero{padding:18px 4%} .pl2-main{padding:8px 4% 36px} }
      `})]})}export{q as default};
