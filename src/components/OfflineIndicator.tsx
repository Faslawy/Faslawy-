import {WifiOff} from 'lucide-react';
import {useOnlineStatus} from '../lib/pwa';

export function OfflineIndicator() {
  const isOnline = useOnlineStatus();
  if (isOnline) return null;

  return (
    <div
      role="status"
      className="fixed bottom-20 left-4 z-50 flex items-center gap-2 rounded-full border border-[#B77A19]/40 bg-[#073D32] px-4 py-2 text-xs font-bold text-[#D4A63A] shadow-lg md:bottom-4"
    >
      <WifiOff className="h-4 w-4 shrink-0" aria-hidden="true" />
      <span>وضع عدم الاتصال — يمكن تسجيل حضور الجلسة المحمّلة والمزامنة عند عودة الشبكة</span>
    </div>
  );
}
