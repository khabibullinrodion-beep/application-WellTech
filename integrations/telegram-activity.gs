// Call from the existing Telegram polling trigger after processing bot subscriptions.
function sendPracticeActivity_() {
  const lock = LockService.getUserLock();
  if (!lock.tryLock(1000)) return;
  try {
    const properties = PropertiesService.getScriptProperties();
    const token = telegramToken_(properties);
    const secret = setting_(properties, 'INTEGRATION_KEY');
    const workerKey = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, 'personal-reminders-v1:' + secret)
      .map(byte => (byte & 255).toString(16).padStart(2, '0')).join('');
    const jobs = practiceActivityRpc_(workerKey, {});
    const messages = {
      first_practice: 'Пользователь завершил первую практику во «Вдох-Выдохе».',
      return_visit: 'Пользователь вернулся во «Вдох-Выдох» в новый день.',
    };
    const chats = {
      owner: properties.getProperty('TG_CHAT_ID'),
      kaleroya: properties.getProperty('REGISTRATION_CHAT_kaleroya'),
      deaplly: properties.getProperty('REGISTRATION_CHAT_deaplly'),
    };
    const cache = CacheService.getScriptCache();
    for (const job of jobs) {
      const time = Utilities.formatDate(new Date(job.happened_at), 'Europe/Moscow', 'dd.MM.yyyy, HH:mm');
      const text = messages[job.kind] + '\n' + time + ' (МСК)';
      for (const recipient of job.pending_recipients) {
        const chatId = chats[recipient];
        const receipt = 'activity:' + job.id + ':' + recipient;
        if (chatId && !cache.get(receipt)) {
          try {
            telegram_(token, 'sendMessage', {chat_id: chatId, text});
            cache.put(receipt, 'sent', 21600);
          } catch (error) {
            console.warn('Telegram activity delivery failed for ' + recipient);
            continue;
          }
        }
        practiceActivityRpc_(workerKey, {event_id: job.id, recipient});
      }
    }
    console.log('Telegram activity queue checked: ' + jobs.length);
  } finally {
    lock.releaseLock();
  }
}

function practiceActivityRpc_(workerKey, payload) {
  const url = 'https://bvbjmytzmtgfihmnbhjo.supabase.co/rest/v1/rpc/telegram_activity_worker';
  const publishableKey = 'sb_publishable_ZsA5-OPKYaoNWm9s9ExdJw_stKddbc5';
  const response = UrlFetchApp.fetch(url, {
    method: 'post',
    headers: {apikey: publishableKey},
    contentType: 'application/json',
    payload: JSON.stringify({worker_key: workerKey, ...payload}),
    muteHttpExceptions: true,
    followRedirects: false,
  });
  if (response.getResponseCode() !== 200) throw new Error('Activity queue unavailable. HTTP ' + response.getResponseCode());
  return JSON.parse(response.getContentText());
}
