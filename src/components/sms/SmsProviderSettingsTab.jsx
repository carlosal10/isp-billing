import React from "react";
import { Field } from "../ui/Field";

export function SmsProviderSettingsTab({ settings, onChangeSettings, onSave }) {
  const twilioDisabled = settings.primaryProvider !== "twilio";
  const atDisabled = settings.primaryProvider !== "africastalking";
  const textSmsDisabled = settings.primaryProvider !== "textsms";

  return (
    <div className="sms-section">
      <div className="sms-row">
        <label className="sms-check">
          <input
            type="checkbox"
            checked={settings.enabled}
            onChange={(e) => onChangeSettings((s) => ({ ...s, enabled: e.target.checked }))}
          />
          <span>Enable SMS</span>
        </label>
      </div>

      <div className="ps-grid">
        <div>
          <label className="ps-subtitle" htmlFor="primaryProvider">
            Primary Provider
          </label>
          <select
            id="primaryProvider"
            className="ps-input"
            value={settings.primaryProvider}
            onChange={(e) =>
              onChangeSettings((s) => ({ ...s, primaryProvider: e.target.value }))
            }
          >
            <option value="twilio">Twilio</option>
            <option value="africastalking">Africa&apos;s Talking</option>
            <option value="textsms">TextSms</option>
            <option value="advanta">Advanta</option>
            <option value="celcom">Celcom Africa</option>
            <option value="hostpinnacle">HostPinnacle</option>
          </select>
        </div>
        <div>
          <label className="ps-subtitle" htmlFor="senderId">
            Sender ID
          </label>
          <input
            id="senderId"
            className="ps-input"
            value={settings.senderId || ""}
            onChange={(e) => onChangeSettings((s) => ({ ...s, senderId: e.target.value }))}
            placeholder="SENDERID"
          />
        </div>
        <div className="sms-align-end">
          <label className="sms-check">
            <input
              type="checkbox"
              checked={!!settings.fallbackEnabled}
              onChange={(e) =>
                onChangeSettings((s) => ({ ...s, fallbackEnabled: e.target.checked }))
              }
            />
            <span>Enable fallback when primary is not configured</span>
          </label>
        </div>
      </div>

      <div className={`sms-card ${twilioDisabled ? "is-disabled" : ""}`}>
        <div className="sms-card-head">
          <h3 className="sms-card-title">Twilio</h3>
          {twilioDisabled && <span className="sms-muted">Disabled (not selected)</span>}
        </div>
        <div className="ps-grid">
          <input
            className="ps-input"
            disabled={twilioDisabled}
            placeholder={
              settings.twilio?.accountSidConfigured
                ? "Account SID configured — enter to replace"
                : "Account SID"
            }
            type="password"
            autoComplete="new-password"
            value={settings.twilio?.accountSid || ""}
            onChange={(e) =>
              onChangeSettings((s) => ({
                ...s,
                twilio: { ...s.twilio, accountSid: e.target.value },
              }))
            }
          />
          <input
            className="ps-input"
            disabled={twilioDisabled}
            placeholder={
              settings.twilio?.authTokenConfigured
                ? "Auth token configured — enter to replace"
                : "Auth Token"
            }
            type="password"
            autoComplete="new-password"
            value={settings.twilio?.authToken || ""}
            onChange={(e) =>
              onChangeSettings((s) => ({
                ...s,
                twilio: { ...s.twilio, authToken: e.target.value },
              }))
            }
          />
          <Field label="From">
            <input
              className="ps-input"
              disabled={twilioDisabled}
              placeholder="From"
              value={settings.twilio?.from || ""}
              onChange={(e) =>
                onChangeSettings((s) => ({
                  ...s,
                  twilio: { ...s.twilio, from: e.target.value },
                }))
              }
            />
          </Field>
        </div>
      </div>

      <div className={`sms-card ${atDisabled ? "is-disabled" : ""}`}>
        <div className="sms-card-head">
          <h3 className="sms-card-title">Africa&apos;s Talking</h3>
          {atDisabled && <span className="sms-muted">Disabled (not selected)</span>}
        </div>
        <div className="ps-grid">
          <input
            className="ps-input"
            disabled={atDisabled}
            placeholder={
              settings.africastalking?.apiKeyConfigured
                ? "API key configured — enter to replace"
                : "API Key"
            }
            type="password"
            autoComplete="new-password"
            value={settings.africastalking?.apiKey || ""}
            onChange={(e) =>
              onChangeSettings((s) => ({
                ...s,
                africastalking: { ...s.africastalking, apiKey: e.target.value },
              }))
            }
          />
          <input
            className="ps-input"
            disabled={atDisabled}
            placeholder={
              settings.africastalking?.usernameConfigured
                ? "Username configured — enter to replace"
                : "Username"
            }
            autoComplete="off"
            value={settings.africastalking?.username || ""}
            onChange={(e) =>
              onChangeSettings((s) => ({
                ...s,
                africastalking: { ...s.africastalking, username: e.target.value },
              }))
            }
          />
          <Field label="From (Sender)">
            <input
              className="ps-input"
              disabled={atDisabled}
              placeholder="From (Sender)"
              value={settings.africastalking?.from || ""}
              onChange={(e) =>
                onChangeSettings((s) => ({
                  ...s,
                  africastalking: { ...s.africastalking, from: e.target.value },
                }))
              }
            />
          </Field>
        </div>
        <label className="sms-check mt-8">
          <input
            type="checkbox"
            disabled={atDisabled}
            checked={!!settings.africastalking?.useSandbox}
            onChange={(e) =>
              onChangeSettings((s) => ({
                ...s,
                africastalking: { ...s.africastalking, useSandbox: e.target.checked },
              }))
            }
          />
          <span>Use Africa&apos;s Talking Sandbox</span>
        </label>
      </div>

      <div className={`sms-card ${textSmsDisabled ? "is-disabled" : ""}`}>
        <div className="sms-card-head">
          <h3 className="sms-card-title">TextSms</h3>
          {textSmsDisabled && <span className="sms-muted">Disabled (not selected)</span>}
        </div>
        <div className="ps-grid">
          <input
            className="ps-input"
            disabled={textSmsDisabled}
            placeholder={
              settings.textsms?.apiKeyConfigured
                ? "API key configured — enter to replace"
                : "API Key"
            }
            type="password"
            autoComplete="new-password"
            value={settings.textsms?.apiKey || ""}
            onChange={(e) =>
              onChangeSettings((s) => ({
                ...s,
                textsms: { ...s.textsms, apiKey: e.target.value },
              }))
            }
          />
          <input
            className="ps-input"
            disabled={textSmsDisabled}
            placeholder={
              settings.textsms?.partnerIdConfigured
                ? "Partner ID configured — enter to replace"
                : "Partner ID"
            }
            autoComplete="off"
            value={settings.textsms?.partnerId || ""}
            onChange={(e) =>
              onChangeSettings((s) => ({
                ...s,
                textsms: { ...s.textsms, partnerId: e.target.value },
              }))
            }
          />
        </div>
        <div className="ps-grid mt-8">
          <Field label="Sender / Shortcode">
            <input
              className="ps-input"
              disabled={textSmsDisabled}
              placeholder="Sender / Shortcode"
              value={settings.textsms?.sender || ""}
              onChange={(e) =>
                onChangeSettings((s) => ({
                  ...s,
                  textsms: { ...s.textsms, sender: e.target.value },
                }))
              }
            />
          </Field>
          <Field label="API URL">
            <input
              className="ps-input"
              disabled={textSmsDisabled}
              placeholder="API URL"
              value={settings.textsms?.baseUrl || ""}
              onChange={(e) =>
                onChangeSettings((s) => ({
                  ...s,
                  textsms: { ...s.textsms, baseUrl: e.target.value },
                }))
              }
            />
          </Field>
        </div>
      </div>

      {[['advanta','Advanta',['apiKey','partnerId','shortcode']],['celcom','Celcom Africa',['apiKey','partnerId','shortcode']],['hostpinnacle','HostPinnacle',['apiKey','userId','password','senderId']]].map(([provider,label,fields])=><div key={provider} className="sms-card">
        <h3 className="sms-card-title">{label}</h3>
        <div className="ps-grid">{fields.map(field=><Field key={field} label={label+" "+field}><input
          type={["apiKey","password"].includes(field)?"password":"text"} autoComplete={["apiKey","password"].includes(field)?"new-password":"off"}
          value={settings[provider]?.[field]||""} placeholder={settings[provider]?.[field+"Configured"]?"Configured — enter to replace":field}
          onChange={e=>onChangeSettings(s=>({...s,[provider]:{...s[provider],[field]:e.target.value}}))}/></Field>)}</div>
        <p className="sms-muted">Uses the supported provider HTTPS endpoint.</p>
      </div>)}
      <div className="sms-card">
        <h3 className="sms-card-title">Reminder Schedule</h3>
        <div className="ps-grid">
          <label className="sms-check">
            <input
              type="checkbox"
              checked={settings.schedule?.reminder5Days}
              onChange={(e) =>
                onChangeSettings((s) => ({
                  ...s,
                  schedule: { ...s.schedule, reminder5Days: e.target.checked },
                }))
              }
            />
            <span>T-5 days</span>
          </label>
          <label className="sms-check">
            <input
              type="checkbox"
              checked={settings.schedule?.reminder3Days}
              onChange={(e) =>
                onChangeSettings((s) => ({
                  ...s,
                  schedule: { ...s.schedule, reminder3Days: e.target.checked },
                }))
              }
            />
            <span>T-3 days</span>
          </label>
          <div>
            <label className="ps-subtitle" htmlFor="warnHours">
              T-0 warn hours
            </label>
            <input
              id="warnHours"
              type="number"
              min="1"
              className="ps-input"
              value={settings.schedule?.dueWarnHours || 4}
              onChange={(e) =>
                onChangeSettings((s) => ({
                  ...s,
                  schedule: { ...s.schedule, dueWarnHours: Number(e.target.value) || 4 },
                }))
              }
            />
          </div>
        </div>
      </div>

      <div className="ps-grid">
        <label className="sms-check">
          <input
            type="checkbox"
            checked={settings.autoSendOnCreate}
            onChange={(e) =>
              onChangeSettings((s) => ({ ...s, autoSendOnCreate: e.target.checked }))
            }
          />
          <span>Auto send paylink on customer creation</span>
        </label>
        <label className="sms-check">
          <input
            type="checkbox"
            checked={settings.autoSendOnPlanChange}
            onChange={(e) =>
              onChangeSettings((s) => ({ ...s, autoSendOnPlanChange: e.target.checked }))
            }
          />
          <span>Auto send paylink when plan changes</span>
        </label>
        <div>
          <label className="ps-subtitle" htmlFor="autoTpl">
            Auto-send template
          </label>
          <select
            id="autoTpl"
            className="ps-input"
            value={settings.autoTemplateType}
            onChange={(e) =>
              onChangeSettings((s) => ({ ...s, autoTemplateType: e.target.value }))
            }
          >
            <option value="payment-link">payment-link</option>
            <option value="reminder-5">reminder-5</option>
            <option value="reminder-3">reminder-3</option>
            <option value="reminder-0">reminder-0</option>
          </select>
        </div>
      </div>

      {[
        {key:"email",title:"Transactional email (HTTPS)",fields:[["fromEmail","Verified sender email"],["fromName","Sender name"],["apiKey","Resend API key",true]]},
        {key:"whatsapp",title:"WhatsApp Cloud API",fields:[["phoneNumberId","Phone number ID"],["businessAccountId","Business account ID"],["accessToken","Access token",true],["verifyToken","Webhook verification token",true],["appSecret","Meta app secret",true],["apiVersion","API version"]]}
      ].map(({key,title,fields})=>(
        <div className="sms-card" key={key}>
          <h3 className="sms-card-title">{title}</h3>
          <label className="sms-check"><input type="checkbox" checked={!!settings[key]?.enabled}
            onChange={e=>onChangeSettings(s=>({...s,[key]:{...s[key],enabled:e.target.checked,...(key==="email"?{transport:"resend"}:{})}}))}/>Enable {key}</label>
          {key==="email"&&settings.email?.transport==="smtp"&&<p className="sms-muted">Legacy SMTP is disabled on shared cloud. Select enable to switch to HTTPS email.</p>}
          <div className="ps-grid">{fields.map(([field,label,secret])=>(
            <Field label={label} key={field}>
              <input className="ps-input" type={secret?"password":"text"} autoComplete={secret?"new-password":"off"}
                placeholder={secret&&settings[key]?.[field+"Configured"]?"Configured — enter to replace":label}
                value={settings[key]?.[field]||""}
                onChange={e=>onChangeSettings(s=>({...s,[key]:{...s[key],...(key==="email"?{transport:"resend"}:{}),[field]:e.target.value}}))}/>
            </Field>
          ))}</div>
        </div>
      ))}
      <button onClick={onSave} className="ps-submit" type="button">
        Save
      </button>
    </div>
  );
}
