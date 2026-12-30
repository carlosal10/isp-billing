import React, { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { portalApi } from '../lib/apiClient';
import { Field } from '../components/ui/Field';
import './Login.css';

export default function PortalSetup() {
  const [ready,setReady]=useState(false);
  useEffect(()=>{setReady(true);},[]);
  const [challengeId, setChallengeId] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const field=name=>({name,disabled:!ready||busy});
  async function submit(event) {
    event.preventDefault(); if(busy||done||!ready)return;
    const form=Object.fromEntries(new FormData(event.currentTarget));
    setError('');
    if (!challengeId && (!form.workspaceName?.trim() || !form.billingAccount?.trim())) {
      setError('Enter your ISP workspace and account number.'); return;
    }
    if (challengeId && form.newPin !== form.confirmPin) {
      setError('The PINs do not match. Enter the same PIN twice.'); return;
    }
    setBusy(true);
    try {
      const { data } = await portalApi.post(challengeId ? '/auth/challenge/complete' : '/auth/challenge',
        challengeId ? { challengeId, code: form.code, newPin: form.newPin } : { tenantName: form.workspaceName.trim(), accountNumber: form.billingAccount.trim() });
      if (data?.ok!==true || (!challengeId && !/^[a-f0-9]{48}$/.test(String(data.challengeId)))) throw Error('Verification could not be started');
      setMessage(data.message);
      if (challengeId) setDone(true); else setChallengeId(data.challengeId);
    } catch (err) { setError(err.response?.data?.error || 'Unable to verify your account. Please try again.'); }
    finally { setBusy(false); }
  }
  return <main className="portal-setup-shell">
    <Link to="/portal/login" className="back-link">← Back to sign in</Link>
    <section className="portal-setup-card">
      <span className="eyebrow">CUSTOMER ACCESS</span>
      <h1>{done ? 'Your PIN is ready' : challengeId ? 'Verify your account' : 'Set up your portal PIN'}</h1>
      <p>Use a code sent to your registered phone to create or reset your PIN. Never share the code or your PIN with anyone. If you cannot receive messages, contact your ISP.</p>
      {message && <p role="status" className="notice">{message}</p>}
      {error && <p role="alert" className="ui-field-error">{error}</p>}
      {!done && <form onSubmit={submit} autoComplete="off" className="stacked-form">
        {!challengeId ? <>
          <Field key="tenant" label="ISP workspace"><input {...field('workspaceName')} required maxLength={120} autoComplete="off" /></Field>
          <Field key="account" label="Account number"><input {...field('billingAccount')} required maxLength={120} autoComplete="off" /></Field>
        </> : <>
          <Field key="code" label="Verification code" hint="Enter the six-digit code. It expires after 10 minutes."><input {...field('code')} required pattern="[0-9]{6}" inputMode="numeric" autoComplete="one-time-code" maxLength={6} /></Field>
          <Field key="pin" label="New PIN" hint="Choose 6 to 8 digits; keep your PIN private."><input {...field('newPin')} type="password" required pattern="[0-9]{6,8}" inputMode="numeric" autoComplete="new-password" maxLength={8} /></Field>
          <Field key="confirm" label="Confirm new PIN"><input {...field('confirmPin')} type="password" required pattern="[0-9]{6,8}" inputMode="numeric" autoComplete="new-password" maxLength={8} /></Field>
          <p>Not received? Wait at least 2 minutes before requesting another code. A newer code replaces the previous one.</p>
        </>}
        <div className="form-actions"><button type="submit" disabled={!ready||busy}>{busy ? 'Please wait…' : challengeId ? 'Verify and save PIN' : 'Send verification code'}</button>
          {challengeId && <button type="button" className="secondary" disabled={busy} onClick={() => { setChallengeId(''); setMessage(''); setError(''); }}>Start again</button>}</div>
      </form>}
      {done && <Link className="btn" to="/portal/login">Sign in to your account</Link>}
    </section>
  </main>;
}
