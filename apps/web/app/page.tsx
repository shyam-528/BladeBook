import { HomeContent } from "@/components/home-content";

export default function Home() {
  return <HomeContent nodeEnv={process.env.NODE_ENV} />;
}
