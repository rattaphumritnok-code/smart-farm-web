// ==========================================
// 1. ตั้งค่าการเชื่อมต่อ Supabase
// ==========================================
const SUPABASE_URL = 'https://elxbbgoefsshgevjfztw.supabase.co'; // ตรวจสอบ URL ของคุณให้ตรง
const SUPABASE_ANON_KEY = 'sb_publishable_gSedYNmPU89LeDAD5Rkl8w_ViHdqIE4';

const db = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

let currentGreenhouseId = null;
let currentDevices = [];

// ==========================================
// 2. เริ่มต้นทำงานเมื่อโหลดหน้าเว็บ
// ==========================================
document.addEventListener('DOMContentLoaded', async () => {
    await loadGreenhouses();

    document.getElementById('greenhouseSelect').addEventListener('change', async (e) => {
        currentGreenhouseId = Number(e.target.value);
        await loadDashboardData();
    });

    document.getElementById('refreshBtn').addEventListener('click', loadDashboardData);
    document.getElementById('sensorSimForm').addEventListener('submit', handleSimulateSensor);
});

// ==========================================
// 3. โหลดรายชื่อโรงเรือนทั้งหมด
// ==========================================
async function loadGreenhouses() {
    const { data, error } = await db
        .from('greenhouses')
        .select('*')
        .order('greenhouse_id', { ascending: true });

    if (error) {
        alert('เชื่อมต่อ Supabase ไม่สำเร็จ: ' + error.message);
        console.error(error);
        return;
    }

    const select = document.getElementById('greenhouseSelect');
    select.innerHTML = '';

    data.forEach((gh) => {
        const option = document.createElement('option');
        option.value = gh.greenhouse_id;
        option.textContent = `${gh.greenhouse_name} (${gh.crop_type})`;
        select.appendChild(option);
    });

    if (data.length > 0) {
        currentGreenhouseId = data[0].greenhouse_id;
        await loadDashboardData();
    }
}

// ==========================================
// 4. โหลดข้อมูลทั้งหมดของโรงเรือนที่เลือก
// ==========================================
async function loadDashboardData() {
    if (!currentGreenhouseId) return;

    // 4.1 รายละเอียดโรงเรือน
    const { data: gh } = await db
        .from('greenhouses')
        .select('*')
        .eq('greenhouse_id', currentGreenhouseId)
        .single();

    if (gh) {
        const statusText = gh.status === 'ACTIVE' ? '🟢 กำลังใช้งาน' : '🟡 ปิดปรับปรุง';
        document.getElementById('greenhouseInfo').innerHTML = `
            <strong>โรงเรือน:</strong> ${gh.greenhouse_name} | 
            <strong>พืชที่ปลูก:</strong> ${gh.crop_type} | 
            <strong>พื้นที่:</strong> ${gh.area_sqm} ตร.ม. | 
            <strong>สถานะ:</strong> ${statusText}
        `;
    }

    // 4.2 รายการอุปกรณ์ในโรงเรือน
    const { data: devices } = await db
        .from('devices')
        .select('*')
        .eq('greenhouse_id', currentGreenhouseId)
        .order('device_id', { ascending: true });

    currentDevices = devices || [];
    renderDeviceControls();
    populateSensorDropdown();

    const deviceIds = currentDevices.map((d) => d.device_id);
    if (deviceIds.length === 0) return;

    // 4.3 ประวัติค่าเซนเซอร์
    const { data: sensorLogs } = await db
        .from('sensor_logs')
        .select('*, devices(device_name)')
        .in('device_id', deviceIds)
        .order('recorded_at', { ascending: false })
        .limit(10);

    updateKpiCards(sensorLogs || []);
    renderSensorLogsTable(sensorLogs || []);

    // 4.4 ประวัติการทำงานอุปกรณ์ควบคุม
    const { data: actuatorLogs } = await db
        .from('actuator_logs')
        .select('*, devices(device_name)')
        .in('device_id', deviceIds)
        .order('changed_at', { ascending: false })
        .limit(10);

    renderActuatorLogsTable(actuatorLogs || []);
}

// ==========================================
// 5. แสดงผลและสั่งงานอุปกรณ์ควบคุม (Actuators)
// ==========================================
function renderDeviceControls() {
    const container = document.getElementById('actuatorControls');
    const actuators = currentDevices.filter((d) => d.device_type === 'actuator');

    if (actuators.length === 0) {
        container.innerHTML = '<p>ไม่มีอุปกรณ์ควบคุมในโรงเรือนนี้</p>';
        return;
    }

    container.innerHTML = actuators.map((dev) => `
        <div class="device-item">
            <div class="device-meta">
                <strong>${dev.device_name}</strong>
                <small>ขาพอร์ต: ${dev.gpio_pin} | ติดตั้ง: ${dev.installed_date}</small>
            </div>
            <div class="device-actions">
                ${dev.device_name.toLowerCase().includes('led') ? `
                    <input type="number" id="pwm_${dev.device_id}" min="0" max="255" value="200" style="width:75px" title="ค่า PWM (0-255)">
                ` : ''}
                <button class="btn btn-on" onclick="controlActuator(${dev.device_id}, 1, '${dev.device_name}')">เปิด (ON)</button>
                <button class="btn btn-off" onclick="controlActuator(${dev.device_id}, 0, '${dev.device_name}')">ปิด (OFF)</button>
            </div>
        </div>
    `).join('');
}

async function controlActuator(deviceId, powerStatus, deviceName) {
    let pwmValue = null;
    const pwmInput = document.getElementById(`pwm_${deviceId}`);
    if (pwmInput) {
        pwmValue = powerStatus === 1 ? Number(pwmInput.value) : 0;
    }

    const { error } = await db.from('actuator_logs').insert([{
        device_id: deviceId,
        power_status: powerStatus,
        pwm_brightness: pwmValue,
        control_mode: 'MANUAL'
    }]);

    if (error) {
        alert('สั่งงานล้มเหลว: ' + error.message);
        return;
    }

    alert(`สั่ง ${powerStatus === 1 ? 'เปิด' : 'ปิด'} ${deviceName} เรียบร้อย!`);
    await loadDashboardData();
}

// ==========================================
// 6. จำลอง ESP32 ส่งค่าเซนเซอร์เข้าฐานข้อมูล
// ==========================================
function populateSensorDropdown() {
    const select = document.getElementById('simDeviceSelect');
    const sensors = currentDevices.filter((d) => d.device_type === 'sensor');
    select.innerHTML = sensors.map((s) =>
        `<option value="${s.device_id}">${s.device_name} (${s.gpio_pin})</option>`
    ).join('');
}

async function handleSimulateSensor(e) {
    e.preventDefault();
    const deviceId = Number(document.getElementById('simDeviceSelect').value);
    const temp = document.getElementById('simTemp').value;
    const humid = document.getElementById('simHumid').value;
    const light = document.getElementById('simLight').value;
    const vr = document.getElementById('simVr').value;

    const payload = {
        device_id: deviceId,
        temperature: temp !== '' ? parseFloat(temp) : null,
        humidity: humid !== '' ? parseFloat(humid) : null,
        light_intensity: light !== '' ? parseInt(light, 10) : null,
        vr_value: vr !== '' ? parseInt(vr, 10) : null
    };

    const { error } = await db.from('sensor_logs').insert([payload]);

    if (error) {
        alert('บันทึกค่าเซนเซอร์ไม่สำเร็จ: ' + error.message);
        return;
    }

    e.target.reset();
    await loadDashboardData();
}

// ==========================================
// 7. อัปเดตการ์ด KPI และตารางประวัติ
// ==========================================
function updateKpiCards(logs) {
    const latestTemp = logs.find((l) => l.temperature !== null);
    const latestHumid = logs.find((l) => l.humidity !== null);
    const latestLight = logs.find((l) => l.light_intensity !== null);
    const latestVr = logs.find((l) => l.vr_value !== null);

    document.getElementById('valTemp').textContent = latestTemp ? `${latestTemp.temperature} °C` : '-- °C';
    document.getElementById('timeTemp').textContent = latestTemp ? `อัปเดต: ${formatTime(latestTemp.recorded_at)}` : 'ไม่มีข้อมูล';

    document.getElementById('valHumid').textContent = latestHumid ? `${latestHumid.humidity} %` : '-- %';
    document.getElementById('timeHumid').textContent = latestHumid ? `อัปเดต: ${formatTime(latestHumid.recorded_at)}` : 'ไม่มีข้อมูล';

    document.getElementById('valLight').textContent = latestLight ? latestLight.light_intensity : '--';
    document.getElementById('valVr').textContent = latestVr ? latestVr.vr_value : '--';
}

function renderSensorLogsTable(logs) {
    const tbody = document.getElementById('sensorLogsBody');
    tbody.innerHTML = logs.map((row) => `
        <tr>
            <td><strong>${row.devices?.device_name || '-'}</strong></td>
            <td>${row.temperature ?? '-'}</td>
            <td>${row.humidity ?? '-'}</td>
            <td>${row.light_intensity ?? '-'}</td>
            <td>${row.vr_value ?? '-'}</td>
            <td>${formatTime(row.recorded_at)}</td>
        </tr>
    `).join('');
}

function renderActuatorLogsTable(logs) {
    const tbody = document.getElementById('actuatorLogsBody');
    tbody.innerHTML = logs.map((row) => `
        <tr>
            <td><strong>${row.devices?.device_name || '-'}</strong></td>
            <td>
                <span class="badge ${row.power_status === 1 ? 'badge-on' : 'badge-off'}">
                    ${row.power_status === 1 ? 'ON' : 'OFF'}
                </span>
            </td>
            <td>${row.pwm_brightness ?? '-'}</td>
            <td>${row.control_mode}</td>
            <td>${formatTime(row.changed_at)}</td>
        </tr>
    `).join('');
}

function formatTime(isoString) {
    return new Date(isoString).toLocaleTimeString('th-TH', {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit'
    });
}