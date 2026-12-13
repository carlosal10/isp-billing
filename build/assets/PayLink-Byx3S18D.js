import{j as e}from"./motion-y8YjTmWF.js";import{a as o}from"./charts-B2iCdwyC.js";import{c as S}from"./index-DScb5RxU.js";function B(){return o.useMemo(()=>new URLSearchParams(window.location.search),[])}function P(n){if(n==null)return"";try{return`KES ${new Intl.NumberFormat("en-KE").format(Number(n))}`}catch{return`KES ${n}`}}function L(n){if(!n)return"";try{return new Date(n).toLocaleDateString(void 0,{year:"numeric",month:"short",day:"numeric"})}catch{return new Date(n).toLocaleDateString()}}function R(n){if(!n)return"";let t=String(n).replace(/\D/g,"");return t.startsWith("0")&&(t=t.slice(1)),t.startsWith("254")&&(t=t.slice(3)),t.startsWith("7")&&t.length===9?`254${t}`:""}function A(){var D;const t=B().get("token"),[l,K]=o.useState(null),[g,w]=o.useState(!0),[c,x]=o.useState(""),[f,X]=o.useState(""),[v,C]=o.useState(!1),[k,u]=o.useState(""),[j,M]=o.useState(""),r=(l==null?void 0:l.plan)||null,F=((l==null?void 0:l.otherPlans)||[]).filter(a=>a._id!==(r==null?void 0:r._id)),N=o.useCallback(async()=>{var a,p,m,i;w(!0),x(""),u("");try{const s=await S.get("/paylink/info",{params:{token:t}});if(K(s.data),(p=(a=s==null?void 0:s.data)==null?void 0:a.customer)!=null&&p.phone){const y=String(s.data.customer.phone);X(d=>d||y)}}catch(s){x(((i=(m=s==null?void 0:s.response)==null?void 0:m.data)==null?void 0:i.message)||(s==null?void 0:s.message)||"Failed to load")}finally{w(!1)}},[t]);o.useEffect(()=>{if(!t){x("Missing token"),w(!1);return}N()},[t,N]);const b=R(f),E=!!(r!=null&&r.price)&&!!b&&!v;async function I(){var a,p,m;if(!(!t||!b)){C(!0),u(""),x("");try{const i=await S.post("/paylink/stk",{token:t,phone:b}),s=(a=i==null?void 0:i.data)==null?void 0:a.paymentId;u("Payment request sent. Check your phone to approve."),s&&T(s,t)}catch(i){x(((m=(p=i==null?void 0:i.response)==null?void 0:p.data)==null?void 0:m.message)||(i==null?void 0:i.message)||"Failed to initiate payment")}finally{C(!1)}}}const T=o.useCallback(async(a,p)=>{var y;const m=Date.now(),i=120*1e3,s=d=>new Promise(h=>setTimeout(h,d));for(;Date.now()-m<i;){try{const d=await S.get("/paylink/status",{params:{paymentId:a,token:p}}),h=(y=d==null?void 0:d.data)==null?void 0:y.status;if(M(h||""),h==="Success"||h==="Validated"){u("Payment successful. Thank you!");return}if(h==="Failed"||h==="Reversed"){x("Payment failed. If charged, contact support with M-Pesa code.");return}}catch{}await s(3e3)}u(d=>d||"Still processing. You will be notified once confirmed.")},[]);function $(a){a.key==="Enter"&&E&&(a.preventDefault(),I())}return e.jsxs("div",{className:"pl2-wrap",children:[e.jsxs("header",{className:"pl2-nav","aria-label":"Brand and security",children:[e.jsxs("div",{className:"brand",children:[e.jsx("span",{className:"logo-dot","aria-hidden":"true"}),e.jsx("strong",{children:"KT‑SwiftBridge"})]}),e.jsxs("div",{className:"secure",children:[e.jsx("span",{className:"lock","aria-hidden":!0,children:"🔒"})," Secure Checkout"]})]}),e.jsxs("section",{className:"pl2-hero","aria-labelledby":"hero-title",children:[e.jsxs("div",{className:"hero-content",children:[e.jsx("h1",{id:"hero-title",children:"Pay your internet in seconds—then get back to what matters."}),e.jsx("p",{className:"hero-sub",children:"Fast STK Push • Bank‑grade security • Instant confirmation"}),e.jsxs("ol",{className:"steps","aria-label":"How it works",children:[e.jsxs("li",{className:"step done",children:[e.jsx("span",{className:"badge",children:"1"})," Enter phone"]}),e.jsxs("li",{className:`step ${v?"active":""}`,children:[e.jsx("span",{className:"badge",children:"2"})," Approve STK"]}),e.jsxs("li",{className:`step ${j?"active":""}`,children:[e.jsx("span",{className:"badge",children:"3"})," Connected"]})]})]}),e.jsx("div",{className:"hero-float","aria-hidden":"true"})]}),e.jsxs("main",{className:"pl2-main",role:"main",children:[e.jsxs("section",{className:"panel pay","aria-labelledby":"pay-title",children:[e.jsx("h2",{id:"pay-title",children:"Complete your payment"}),e.jsx("p",{className:"muted",children:"M‑Pesa STK will pop up on your phone. No fees added."}),g&&e.jsxs("div",{className:"skeleton","aria-busy":!0,children:[e.jsx("div",{className:"sk sk-line w-60"}),e.jsx("div",{className:"sk sk-line w-80"}),e.jsx("div",{className:"sk sk-box"})]}),!g&&c&&e.jsxs("div",{className:"alert error",role:"alert",children:[e.jsx("div",{className:"alert-title",children:"We couldn’t load your link"}),e.jsx("div",{className:"alert-text",children:c}),e.jsx("button",{className:"btn ghost",onClick:N,type:"button",children:"Retry"})]}),!g&&!c&&l&&e.jsxs(e.Fragment,{children:[e.jsx("label",{htmlFor:"phone",className:"label",children:"Pay from phone number"}),e.jsxs("div",{className:"phone-row",children:[e.jsx("div",{className:"prefix",children:"+254"}),e.jsx("input",{id:"phone",className:`input ${f&&!b?"invalid":""}`,value:f.startsWith("+254")?f.replace("+254",""):f,onChange:a=>X(a.target.value),onKeyDown:$,inputMode:"numeric",autoComplete:"tel",placeholder:"7XXXXXXXX"})]}),e.jsx("small",{className:"hint",children:"Safaricom numbers only. You’ll receive an STK prompt to approve."}),f&&!b&&e.jsxs("div",{className:"inline-error",role:"alert",children:["Enter a valid number like ",e.jsx("strong",{children:"07XXXXXXXX"}),"."]}),e.jsx("button",{className:"btn primary",onClick:I,disabled:!E,type:"button","aria-live":"polite",children:v?"Sending…":`Pay ${P(r==null?void 0:r.price)} via M‑Pesa`}),(k||c)&&e.jsx("div",{className:`alert ${k?"ok":"error"}`,role:"status","aria-live":"polite",children:k||c}),j&&!c&&e.jsxs("div",{className:"status-pill","aria-live":"polite",children:["Status: ",j]}),e.jsxs("div",{className:"trust",children:[e.jsx("span",{className:"dot"})," Trusted by growing ISPs • Secured with TLS 1.2+"]})]})]}),e.jsxs("aside",{className:"panel summary","aria-labelledby":"sum-title",children:[e.jsx("h3",{id:"sum-title",children:"Your plan"}),g&&e.jsx("div",{className:"sk sk-box"}),!g&&!c&&l&&e.jsxs(e.Fragment,{children:[e.jsxs("div",{className:"plan",children:[e.jsxs("div",{className:"plan-h",children:[e.jsxs("div",{children:[e.jsx("div",{className:"plan-name",children:r==null?void 0:r.name}),e.jsx("div",{className:"plan-desc",children:r==null?void 0:r.description})]}),e.jsx("div",{className:"plan-price",children:P(r==null?void 0:r.price)})]}),e.jsxs("div",{className:"plan-meta",children:["Expiry: ",e.jsx("strong",{children:L(l.dueAt)})]}),e.jsxs("div",{className:"customer",children:["Customer: ",e.jsx("strong",{children:((D=l.customer)==null?void 0:D.name)||"Customer"})]})]}),!!F.length&&e.jsxs("div",{className:"other",children:[e.jsx("div",{className:"other-h",children:"Other plans"}),e.jsx("div",{className:"other-grid",children:F.map(a=>e.jsxs("div",{className:"other-item",tabIndex:0,children:[e.jsx("div",{className:"nm",children:a.name}),e.jsx("div",{className:"ds",children:a.description}),e.jsx("div",{className:"pr",children:P(a.price)})]},a._id))}),e.jsx("p",{className:"other-note",children:"Want to switch or upgrade? Contact support before paying."})]})]})]})]}),e.jsx("footer",{className:"pl2-footer",children:"Payments are processed securely. Need help? Contact your ISP."}),e.jsx("style",{children:`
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
      `})]})}export{A as default};
