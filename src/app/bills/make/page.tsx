import { redirect } from "next/navigation";

// "Make bill" (record what came back, then the final bill) is on the bill itself now, under Goods and Payments.
// Old links and shortcuts open the bills whose goods are out; ?no= finds that bill.
export default async function MakeBillPage({ searchParams }: { searchParams: Promise<{ no?: string }> }) {
  const { no } = await searchParams;
  redirect(no ? `/bills?show=all&find=${encodeURIComponent(no)}` : "/bills?show=out");
}
