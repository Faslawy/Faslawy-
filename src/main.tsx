import {Component, type ReactNode} from 'react';
import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import './index.css';

interface ErrorBoundaryState {
  error: Error | null;
}

class RootErrorBoundary extends Component<{children: ReactNode}, ErrorBoundaryState> {
  state: ErrorBoundaryState = {error: null};

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {error};
  }

  render() {
    if (this.state.error) {
      return (
        <div
          dir="rtl"
          className="flex min-h-screen items-center justify-center bg-[#F5F8F6] p-6 text-right text-[#1B2E28]"
        >
          <div className="w-full max-w-md rounded-2xl border border-red-200 bg-white p-6 shadow-sm">
            <h1 className="text-lg font-extrabold text-[#073D32]">حدث خطأ غير متوقع أثناء تشغيل فصلاوي</h1>
            <p className="mt-2 text-sm text-[#64736D]">
              يرجى تحديث الصفحة أو مسح ذاكرة التخزين المؤقت للمتصفح والمحاولة مرة أخرى.
            </p>
            <p dir="ltr" className="mt-3 rounded-lg bg-[#F5F8F6] p-2.5 text-xs text-red-700 break-words">
              {this.state.error.message}
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="mt-4 min-h-[44px] w-full cursor-pointer rounded-xl bg-[#075B45] px-4 py-2 text-sm font-bold text-white"
            >
              إعادة تحميل الصفحة
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

createRoot(document.getElementById('root')!).render(
  <RootErrorBoundary>
    <App />
  </RootErrorBoundary>,
);
