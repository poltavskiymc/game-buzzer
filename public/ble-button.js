const SERVICE_UUID        = 'a1b2c3d4-e5f6-7890-abcd-ef1234567890';
const CHARACTERISTIC_UUID = 'a1b2c3d4-e5f6-7890-abcd-ef1234567891';

const BLEButtons = (() => {
  const connected = new Map(); // deviceId → name

  async function connect() {
    if (!navigator.bluetooth) {
      alert('Web Bluetooth не поддерживается. Используй Chrome.');
      return;
    }
    try {
      const device = await navigator.bluetooth.requestDevice({
        filters: [{ services: [SERVICE_UUID] }]
      });
      await setup(device);
    } catch (e) {
      if (e.name !== 'NotFoundError') console.error('BLE:', e);
    }
  }

  async function setup(device) {
    device.addEventListener('gattserverdisconnected', () => {
      connected.delete(device.id);
      window.dispatchEvent(new CustomEvent('bledisconnected', { detail: { deviceId: device.id } }));
      updateUI();
      setTimeout(() => setup(device).catch(() => {}), 2000);
    });

    const server = await device.gatt.connect();
    const service = await server.getPrimaryService(SERVICE_UUID);
    const char = await service.getCharacteristic(CHARACTERISTIC_UUID);
    await char.startNotifications();

    char.addEventListener('characteristicvaluechanged', () => {
      window.dispatchEvent(new CustomEvent('blepress', { detail: { deviceId: device.id, name: device.name } }));
    });

    connected.set(device.id, device.name);
    window.dispatchEvent(new CustomEvent('bleconnected', { detail: { deviceId: device.id, deviceName: device.name } }));
    updateUI();
  }

  function updateUI() {
    const btn = document.getElementById('ble-btn');
    if (!btn) return;
    const n = connected.size;
    btn.textContent = n > 0 ? `🎮 BLE (${n})` : '🎮 BLE кнопка';
  }

  return { connect };
})();
