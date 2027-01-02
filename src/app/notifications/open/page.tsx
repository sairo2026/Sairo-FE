import type { Metadata } from "next";
import { NotificationOpenScreen } from "@/features/home/components/notification-open-screen";
import { parseNotificationId } from "@/features/home/model/pending-notification";

export const metadata: Metadata = { title: "알림 열기", robots: { index: false, follow: false } };

/** 휴대전화 알림을 눌렀을 때 앱이 여는 주소. 어느 화면으로 갈지는 서버가 지금 권한으로 정한다. */
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ id?: string | string[] }>;
}) {
  const { id } = await searchParams;
  return <NotificationOpenScreen notificationId={parseNotificationId(id)} />;
}
