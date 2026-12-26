'use strict';

function httpError(statusCode, message) {
  const err = new Error(message);
  err.statusCode = statusCode;
  return err;
}

async function defaultHttpJson(url, { method = 'GET', headers = {}, body } = {}) {
  const res = await fetch(url, {
    method,
    redirect: 'error',
    signal: AbortSignal.timeout(15000),
    headers: { 'Content-Type': 'application/json', ...headers },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let data = text;
  try {
    data = JSON.parse(text);
  } catch {
    // non-json
  }
  if (!res.ok) {
    throw httpError(502, 'GenieACS rejected the task (' + res.status + ')');
  }
  return data;
}

async function triggerGenieAcsTask({
  baseUrl,
  apiKey = '',
  deviceId,
  taskName = 'reboot',
  parameterValues = [],
  httpJson = defaultHttpJson,
}) {
  if (!baseUrl || !deviceId) {
    throw httpError(400, 'GenieACS baseUrl and deviceId are required.');
  }
  const allowedTasks = ['reboot', 'factoryReset', 'refreshObject', 'setParameterValues', 'getParameterValues'];
  if (!allowedTasks.includes(taskName)) {
    throw httpError(400, `Unsupported TR-069 task "${taskName}".`);
  }

  const endpoint = `${String(baseUrl).replace(/\/+$/, '')}/devices/${encodeURIComponent(deviceId)}/tasks?connection_request`;
  const payload =
    taskName === 'setParameterValues'
      ? { name: 'setParameterValues', parameterValues }
      : { name: taskName };

  const response = await httpJson(endpoint, {
    method: 'POST',
    headers: apiKey ? { 'X-API-Key': apiKey } : {},
    body: payload,
  });

  return {
    provider: 'genieacs_tr069',
    deviceId,
    taskName,
    response,
  };
}

function classifyOpticalPower(rxPowerDbm) {
  const rx = Number(rxPowerDbm);
  if (!Number.isFinite(rx)) return { status: 'unknown', label: 'No optical reading' };
  if (rx > -8) return { status: 'warning', label: 'Signal too strong (risk of receiver saturation)' };
  if (rx >= -25) return { status: 'good', label: 'Healthy optical signal' };
  if (rx >= -28) return { status: 'warning', label: 'Marginal optical signal (inspect splice/connector)' };
  return { status: 'critical', label: 'Critical fiber attenuation / LOS risk' };
}

function generateOltOnuProvisioningScript({
  vendor = 'huawei',
  frame = 0,
  slot = 1,
  port = 0,
  onuId = 1,
  serialNumber,
  vlanId = 100,
  lineProfile = 'FTTH_LINE',
  srvProfile = 'FTTH_SRV',
  description = 'Subscriber_ONU',
}) {
  const v = String(vendor || 'huawei').trim().toLowerCase();
  const sn = String(serialNumber || '').trim().toUpperCase();
  if (!/^[A-Z0-9]{8,32}$/.test(sn)||![frame,slot,port,onuId].every(v=>Number.isInteger(Number(v))&&Number(v)>=0&&Number(v)<=4095)||!Number.isInteger(Number(vlanId))||Number(vlanId)<1||Number(vlanId)>4094||![lineProfile,srvProfile,description].every(v=>typeof v==='string'&&/^[A-Za-z0-9_.-]{1,64}$/.test(v)))throw httpError(400,'Invalid ONU provisioning fields');

  [frame,slot,port,onuId,vlanId]=[frame,slot,port,onuId,vlanId].map(Number);

  if (v === 'huawei') {
    const script = [
      `# Huawei MA5600/MA5800 GPON ONU Provisioning`,
      `config`,
      `interface gpon ${frame}/${slot}`,
      `ont add ${port} ${onuId} sn-auth "${sn}" omci ont-lineprofile-name "${lineProfile}" ont-srvprofile-name "${srvProfile}" desc "${description}"`,
      `ont port native-vlan ${port} ${onuId} eth 1 vlan ${vlanId} priority 0`,
      `quit`,
      `service-port vlan ${vlanId} gpon ${frame}/${slot}/${port} ont ${onuId} gemport 1 multi-service user-vlan ${vlanId} tag-transform translate`,
      `save`,
    ].join('\n');
    return { vendor: 'huawei', serialNumber: sn, script };
  }

  if (v === 'zte') {
    const script = [
      `# ZTE C300/C320 GPON ONU Provisioning`,
      `configure terminal`,
      `interface gpon-olt_${frame}/${slot}/${port}`,
      `onu ${onuId} type ZTE-F660 sn ${sn}`,
      `exit`,
      `interface gpon-onu_${frame}/${slot}/${port}:${onuId}`,
      `name ${description}`,
      `tcont 1 profile ${lineProfile}`,
      `gemport 1 tcont 1`,
      `service-port 1 vport 1 user-vlan ${vlanId} vlan ${vlanId}`,
      `exit`,
      `write`,
    ].join('\n');
    return { vendor: 'zte', serialNumber: sn, script };
  }

  if (v === 'vsol') {
    const script = [
      `# VSOL GPON/EPON ONU Provisioning`,
      `configure terminal`,
      `interface gpon 0/${port}`,
      `ont add ${port} ${onuId} sn-auth ${sn} ont-lineprofile-id 1 ont-srvprofile-id 1 desc ${description}`,
      `ont port native-vlan ${port} ${onuId} eth 1 vlan ${vlanId}`,
      `exit`,
      `service-port vlan ${vlanId} gpon 0/${port} ont ${onuId} gemport 1 user-vlan ${vlanId}`,
      `write`,
    ].join('\n');
    return { vendor: 'vsol', serialNumber: sn, script };
  }

  throw httpError(400, `Unsupported OLT vendor "${vendor}". Supported: huawei, zte, vsol.`);
}

module.exports = {
  triggerGenieAcsTask,
  classifyOpticalPower,
  generateOltOnuProvisioningScript,
};
