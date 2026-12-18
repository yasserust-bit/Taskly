'use strict';

/* ============================================================
   TasklyMock · placeholder data for visual work ONLY.
   Isolated on purpose:
     - off by default
     - switched on with ?mock=1 in the URL, or by setting
       TASKLY_MOCK_ENABLED = true below
     - never calls the API, never writes, never signs in
   The dashboard asks TasklyMock.active() first and uses the real
   state (S) when this returns false.
   ============================================================ */
window.TASKLY_MOCK_ENABLED = false;

(function () {
  const params = new URLSearchParams(location.search);
  const fromUrl = params.get('mock') === '1';

  function active() {
    return fromUrl || window.TASKLY_MOCK_ENABLED === true;
  }

  function data() {
    const now = new Date();
    const hh = now.getHours();
    return {
      user: { name: 'ياسر', level: 5, coins: 120, xp: 640 },
      greetingHint: hh < 12 ? 'صباح الخير' : hh < 17 ? 'نهارك سعيد' : 'مساء الخير',
      stats: { tasksLeft: 5, tasksTotal: 12, coins: 120, coinsToday: 30, progress: 78, achievements: 12 },
      session: { title: 'مراجعة درس الميكانيكا', meta: 'ميكانيكا', when: 'بعد ساعتين' },
      chart: [42, 68, 51, 96, 74, 88, 60],
      subjects: [
        { name: 'الميكانيكا', progress: 90 },
        { name: 'الفيزياء', progress: 74 },
        { name: 'الرياضيات', progress: 62 },
        { name: 'البرمجة', progress: 48 }
      ],
      activity: [
        { text: 'خلّصت مهمة: مراجعة درس الميكانيكا', when: 'قبل 12 دقيقة', tone: 'green' },
        { text: 'كسبت 30 كوين من جلسة مذاكرة', when: 'قبل ساعة', tone: 'cyan' },
        { text: 'أضفت مادة جديدة: الفيزياء', when: 'اليوم', tone: '' },
        { text: 'وصلت للمستوى 5', when: 'أمس', tone: '' }
      ],
      tasks: [
        { title: 'مراجعة درس الميكانيكا', meta: 'ميكانيكا', when: 'اليوم', badge: 'عالية' },
        { title: 'حل مسائل الفيزياء', meta: 'فيزياء', when: 'بكرة', badge: 'متوسطة' },
        { title: 'تلخيص محاضرة البرمجة', meta: 'برمجة', when: 'الخميس', badge: 'عادية' }
      ]
    };
  }

  window.TasklyMock = { active, data };
})();
