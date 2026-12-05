const API = '/api/information-D1';

export async function vehicleRequest(params, method = 'GET', body, signal) {
    const response = await fetch(API + (params ? '?' + params : ''), {
        method, credentials: 'same-origin', signal,
        ...(body && { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
    });
    const data = await response.json().catch(() => null);
    if (!response.ok || !data) {
        throw Object.assign(new Error(data?.message || '车辆服务暂不可用，请稍后重试'), {
            index: data?.index, field: data?.field, status: response.status,
        });
    }
    return data;
}
