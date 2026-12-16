import "./globals.css";
export const metadata = {
  title: "行舟 · 旅游协作台",
  description: "旅游订单与供应商管理",
};
export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="zh-CN">
      <body>{children}</body>
    </html>
  );
}
