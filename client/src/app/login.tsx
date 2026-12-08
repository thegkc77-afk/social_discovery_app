import { Redirect } from 'expo-router';

// Password sign-in is gone: everyone logs in with an emailed code.
export default function LoginScreen() {
  return <Redirect href="/onboarding/email" />;
}
