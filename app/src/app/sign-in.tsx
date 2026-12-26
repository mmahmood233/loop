import { useState } from 'react';
import { KeyboardAvoidingView, ScrollView, StyleSheet } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Button, Field, T } from '@/components/ui';
import { track } from '@/lib/analytics';
import { errorText } from '@/lib/format';
import { supabase } from '@/lib/supabase';

export default function SignIn() {
  const [creating, setCreating] = useState(true);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<{ field: 'name' | 'email' | 'password' | 'form'; text: string } | null>(null);
  const errorFor = (field: 'name' | 'email' | 'password' | 'form') => (error?.field === field ? error.text : null);
  const [busy, setBusy] = useState(false);

  async function submit() {
    if (creating && !name.trim()) return setError({ field: 'name', text: 'Enter the name buyers and sellers will see.' });
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) return setError({ field: 'email', text: 'Enter a valid email address.' });
    if (password.length < 8) return setError({ field: 'password', text: 'Use a password with at least 8 characters.' });
    setBusy(true);
    setError(null);
    try {
      const credentials = { email: email.trim(), password };
      const { data, error: failed } = creating
        ? await supabase.auth.signUp({ ...credentials, options: { data: { display_name: name.trim() } } })
        : await supabase.auth.signInWithPassword(credentials);
      if (failed) setError({ field: 'form', text: errorText(failed) });
      else if (!data.session) setError({ field: 'form', text: 'Check your email to confirm your account, then sign in.' });
      else track(creating ? 'sign_up' : 'login', { method: 'email' });
    } catch (e) {
      setError({ field: 'form', text: errorText(e) });
    }
    setBusy(false);
  }

  return (
    <SafeAreaView style={styles.fill}>
      <KeyboardAvoidingView behavior="padding" style={styles.fill}>
        <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
          <T v="display">{creating ? 'Clear your closet.\nFind something better.' : 'Welcome back.'}</T>
          <T tone="muted" style={styles.intro}>Buy and sell second-hand clothes and sneakers.</T>
          {creating ? <Field label="Your name" value={name} onChangeText={setName} autoComplete="name" textContentType="name" maxLength={40} returnKeyType="next" error={errorFor('name')} /> : null}
          <Field label="Email" value={email} onChangeText={setEmail} autoCapitalize="none" autoCorrect={false} autoComplete="email" keyboardType="email-address" textContentType="emailAddress" error={errorFor('email')} />
          <Field label="Password" value={password} onChangeText={setPassword} secureTextEntry autoCapitalize="none" autoComplete={creating ? 'new-password' : 'current-password'} textContentType={creating ? 'newPassword' : 'password'} error={errorFor('password')} onSubmitEditing={submit} returnKeyType="go" />
          {errorFor('form') ? <T tone="danger" accessibilityLiveRegion="polite">{errorFor('form')}</T> : null}
          <Button title={creating ? 'Create account' : 'Sign in'} onPress={submit} busy={busy} />
          <Button kind="secondary" title={creating ? 'I already have an account' : 'Create a new account'} onPress={() => { setCreating(!creating); setError(null); }} disabled={busy} />
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({ fill: { flex: 1 }, content: { flexGrow: 1, justifyContent: 'center', padding: 24, gap: 16 }, intro: { marginBottom: 12 } });
