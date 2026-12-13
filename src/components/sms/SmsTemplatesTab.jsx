import React from "react";

export function SmsTemplatesTab({ templates, onChangeTemplates, onSaveTemplate }) {
  return (
    <div className="sms-section">
      {templates.map((t, idx) => (
        <div className="sms-card" key={`${t.type}:${t.language}:${idx}`}>
          <div className="sms-card-head">
            <div className="sms-card-title">
              {t.type} <span className="sms-muted">({t.language})</span>
            </div>
            <label className="sms-check">
              <input
                type="checkbox"
                checked={!!t.active}
                onChange={(e) =>
                  onChangeTemplates((arr) =>
                    arr.map((x, i) => (i === idx ? { ...x, active: e.target.checked } : x))
                  )
                }
              />
              <span>Active</span>
            </label>
          </div>

          <textarea
            rows={3}
            className="ps-input sms-textarea"
            value={t.body}
            onChange={(e) =>
              onChangeTemplates((arr) =>
                arr.map((x, i) => (i === idx ? { ...x, body: e.target.value } : x))
              )
            }
          />

          <div className="sms-actions">
            <button onClick={() => onSaveTemplate(templates[idx])} className="ps-tab" type="button">
              Save
            </button>
          </div>
        </div>
      ))}
    </div>
  );
}
