import React, { useState } from 'react';
import { useAuth } from '../../context/AuthContext';
import { BAMAKO_COMMUNES } from '../../lib/zones';
import {
  INTERNATIONAL_DIAL_CODES,
  composeInternationalPhoneE164,
  isValidPhoneForDialCode,
} from '../../lib/authVerification';
import { validatePassword } from '../../lib/security';
import {
  X,
  ShieldCheck,
  Eye,
  EyeOff,
  Upload,
  Camera,
  FileCheck,
  Smartphone,
  Lock,
  ChevronDown,
  Loader2,
  UserCheck,
} from 'lucide-react';

interface AuthFormProps {
  defaultMode?: 'login' | 'signup_client' | 'signup_courier';
  onSuccess?: () => void;
}

export const AuthFormContent: React.FC<AuthFormProps> = ({
  defaultMode = 'login',
  onSuccess,
}) => {
  const {
    signInClientOrCourier,
    signInAdminTransition,
    signUpClient,
    signUpCourier,
  } = useAuth();

  const [mode, setMode] = useState<'login' | 'signup_client' | 'signup_courier'>(defaultMode);
  const [logoError, setLogoError] = useState(false);

  // Unified Client & Courier Login State (Téléphone +223 ou E-mail + Mot de passe)
  const [loginIdentifier, setLoginIdentifier] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [showLoginPassword, setShowLoginPassword] = useState(false);
  const [rememberMe, setRememberMe] = useState(true);

  // Registration Phone + Password State (Client & Courier)
  const [dialCode, setDialCode] = useState('+223');
  const [phone, setPhone] = useState('');
  const [signupPassword, setSignupPassword] = useState('');
  const [signupPasswordConfirm, setSignupPasswordConfirm] = useState('');
  const [showSignupPassword, setShowSignupPassword] = useState(false);

  const selectedDialOption =
    INTERNATIONAL_DIAL_CODES.find((d) => d.code === dialCode) || INTERNATIONAL_DIAL_CODES[0];
  const resolvedE164Phone = composeInternationalPhoneE164(dialCode, phone);

  // Common onboarding state
  const [fullName, setFullName] = useState('');
  const [optionalEmail, setOptionalEmail] = useState('');
  const [commune, setCommune] = useState('Commune IV');
  const [quartier, setQuartier] = useState('Hamdallaye ACI 2000');
  const [addressDetails, setAddressDetails] = useState('');

  // Discreet Admin access (preserved exclusively for Admin)
  const [adminTransitionOpen, setAdminTransitionOpen] = useState(false);
  const [adminEmail, setAdminEmail] = useState('');
  const [adminPassword, setAdminPassword] = useState('');
  const [showAdminPassword, setShowAdminPassword] = useState(false);
  const [adminLoading, setAdminLoading] = useState(false);
  const [adminErrorMsg, setAdminErrorMsg] = useState<string | null>(null);

  // Courier-specific states
  const [vehicleType, setVehicleType] = useState<'moto' | 'tricycle' | 'voiture' | 'camionnette'>('moto');
  const [vehiclePlate, setVehiclePlate] = useState('');
  const [driverLicenseNumber, setDriverLicenseNumber] = useState('');
  const [idDocumentType, setIdDocumentType] = useState<'NINA' | 'Carte Biométrique' | 'Passeport' | 'Permis'>('NINA');
  const [idDocumentNumber, setIdDocumentNumber] = useState('');
  const [profilePhotoDataUrl, setProfilePhotoDataUrl] = useState<string | undefined>(undefined);
  const [profilePhotoFile, setProfilePhotoFile] = useState<File | null>(null);
  const [idDocumentFile, setIdDocumentFile] = useState<File | null>(null);
  const [driverLicenseFile, setDriverLicenseFile] = useState<File | null>(null);

  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const handleModeSwitch = (nextMode: 'login' | 'signup_client' | 'signup_courier') => {
    setMode(nextMode);
    setErrorMsg(null);
    setSuccessMsg(null);
  };

  const handleProfilePhotoChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setProfilePhotoFile(file);
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setProfilePhotoDataUrl(reader.result);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setErrorMsg(null);
    setSuccessMsg(null);

    try {
      if (mode === 'login') {
        const res = await signInClientOrCourier(loginIdentifier, loginPassword, rememberMe);
        if (res.success) {
          onSuccess?.();
        } else {
          setErrorMsg(res.error || 'Identifiant ou mot de passe incorrect.');
        }
        return;
      }

      if (!isValidPhoneForDialCode(dialCode, phone) || !resolvedE164Phone) {
        setErrorMsg(
          `Numéro de téléphone invalide pour ${selectedDialOption.country} (${selectedDialOption.code}). Exemple : ${selectedDialOption.placeholder}.`
        );
        return;
      }

      const pwdCheck = validatePassword(signupPassword);
      if (!pwdCheck.valid) {
        setErrorMsg(pwdCheck.reason || 'Mot de passe trop faible.');
        return;
      }
      if (signupPassword !== signupPasswordConfirm) {
        setErrorMsg('Les deux mots de passe ne correspondent pas.');
        return;
      }

      if (mode === 'signup_client') {
        const res = await signUpClient({
          fullName,
          phone: resolvedE164Phone,
          email: optionalEmail.trim() || undefined,
          password: signupPassword,
          commune,
          quartier,
          addressDetails,
        });
        if (res.success) {
          onSuccess?.();
        } else {
          setErrorMsg(res.error || 'Impossible de créer le compte client.');
        }
      } else if (mode === 'signup_courier') {
        if (!fullName.trim() || !vehiclePlate.trim() || !driverLicenseNumber.trim() || !idDocumentNumber.trim()) {
          setErrorMsg('Veuillez renseigner tous les champs obligatoires (véhicule, permis et pièce d’identité).');
          return;
        }
        const res = await signUpCourier({
          fullName,
          phone: resolvedE164Phone,
          email: optionalEmail.trim() || undefined,
          password: signupPassword,
          commune,
          quartier,
          vehicleType,
          vehiclePlate,
          driverLicenseNumber,
          idDocumentType,
          idDocumentNumber,
          profilePhotoDataUrl,
          profilePhotoFile,
          idDocumentFile,
          driverLicenseFile,
          idDocumentFileName: idDocumentFile?.name,
          driverLicenseFileName: driverLicenseFile?.name,
        });
        if (res.success) {
          onSuccess?.();
        } else if (res.pendingConfirmation) {
          setSuccessMsg(res.error || 'Candidature transmise à la direction !');
        } else {
          setErrorMsg(res.error || 'Impossible d’enregistrer votre candidature.');
        }
      }
    } catch (err: any) {
      setErrorMsg(err?.message || 'Une erreur est survenue.');
    } finally {
      setLoading(false);
    }
  };

  const handleAdminTransitionSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAdminLoading(true);
    setAdminErrorMsg(null);
    try {
      const res = await signInAdminTransition(adminEmail, adminPassword);
      if (res.success) {
        onSuccess?.();
      } else {
        setAdminErrorMsg(res.error || 'Identifiants administrateur invalides.');
      }
    } catch (err: any) {
      setAdminErrorMsg(err?.message || 'Erreur lors de la connexion administrateur.');
    } finally {
      setAdminLoading(false);
    }
  };

  const renderPhoneInputBlock = (inputId: string) => (
    <div>
      <label htmlFor={inputId} className="text-slate-400 font-medium block mb-1">
        Numéro de téléphone (+223) *
      </label>
      <div className="flex gap-1.5">
        <label htmlFor={`${inputId}-dial`} className="sr-only">
          Indicatif international
        </label>
        <select
          id={`${inputId}-dial`}
          aria-label="Indicatif international"
          value={dialCode}
          onChange={(e) => setDialCode(e.target.value)}
          className="px-2.5 py-2.5 bg-slate-950 border border-slate-800 rounded-xl text-white text-[11px] font-mono outline-hidden focus:border-orange-500 shrink-0"
        >
          {INTERNATIONAL_DIAL_CODES.map((opt) => (
            <option key={opt.code} value={opt.code}>
              {opt.shortLabel}
            </option>
          ))}
        </select>
        <input
          id={inputId}
          type="tel"
          name="phone"
          autoComplete="tel-national"
          required
          placeholder={selectedDialOption.placeholder}
          value={phone}
          onChange={(e) => setPhone(e.target.value)}
          className="flex-1 min-w-0 px-3 py-2.5 bg-slate-950 border border-slate-800 rounded-xl text-white text-xs outline-hidden focus:border-orange-500 font-mono"
        />
      </div>
    </div>
  );

  const renderSignupPasswordBlock = (prefixId: string) => (
    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
      <div>
        <label htmlFor={`${prefixId}-pwd`} className="text-slate-400 font-medium block mb-1">
          Mot de passe * (8+ car., lettre &amp; chiffre)
        </label>
        <div className="relative">
          <input
            id={`${prefixId}-pwd`}
            type={showSignupPassword ? 'text' : 'password'}
            autoComplete="new-password"
            required
            placeholder="••••••••"
            value={signupPassword}
            onChange={(e) => setSignupPassword(e.target.value)}
            className="w-full px-3 py-2 pr-9 bg-slate-950 border border-slate-800 rounded-xl text-white text-xs outline-hidden focus:border-orange-500 font-mono"
          />
          <button
            type="button"
            onClick={() => setShowSignupPassword((prev) => !prev)}
            aria-label="Afficher ou masquer le mot de passe"
            className="absolute right-2.5 top-2 text-slate-400 hover:text-white"
          >
            {showSignupPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
          </button>
        </div>
      </div>
      <div>
        <label htmlFor={`${prefixId}-pwd-confirm`} className="text-slate-400 font-medium block mb-1">
          Confirmer le mot de passe *
        </label>
        <input
          id={`${prefixId}-pwd-confirm`}
          type={showSignupPassword ? 'text' : 'password'}
          autoComplete="new-password"
          required
          placeholder="••••••••"
          value={signupPasswordConfirm}
          onChange={(e) => setSignupPasswordConfirm(e.target.value)}
          className="w-full px-3 py-2 bg-slate-950 border border-slate-800 rounded-xl text-white text-xs outline-hidden focus:border-orange-500 font-mono"
        />
      </div>
    </div>
  );

  return (
    <div>
      {/* Official Brand Strip */}
      <div className="px-6 py-3 bg-slate-950/90 border-b border-slate-800/80 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          {!logoError ? (
            <div className="w-24 h-7 rounded-lg bg-white px-1.5 flex items-center justify-center shadow-xs shrink-0 overflow-hidden">
              <img
                src="/assets/aistudio/80DE9554-AC80-4D01-B3A7-A0ADD9B7F595_53925645.png"
                alt="Logo BKO-Livraison"
                referrerPolicy="no-referrer"
                onError={() => setLogoError(true)}
                className="w-full h-full object-contain scale-[1.5]"
              />
            </div>
          ) : (
            <div className="w-7 h-7 rounded-lg bg-orange-600 flex items-center justify-center font-black text-white text-[10px] shrink-0">
              BKO
            </div>
          )}
          <span className="text-[11px] font-semibold text-slate-300 truncate">
            Espace Client &amp; Livreur Sécurisé
          </span>
        </div>
        <span className="text-[10px] font-mono text-emerald-400 shrink-0">Accès Sécurisé</span>
      </div>

      {/* Mode Selector Tabs */}
      <div className="grid grid-cols-3 p-1.5 bg-slate-950 border-b border-slate-800 text-[11px] font-semibold text-center">
        <button
          type="button"
          onClick={() => handleModeSwitch('login')}
          className={`py-2 rounded-lg transition ${
            mode === 'login' ? 'bg-orange-600 text-white shadow-xs' : 'text-slate-400 hover:text-white'
          }`}
        >
          Connexion
        </button>
        <button
          type="button"
          onClick={() => handleModeSwitch('signup_client')}
          className={`py-2 rounded-lg transition ${
            mode === 'signup_client' ? 'bg-orange-600 text-white shadow-xs' : 'text-slate-400 hover:text-white'
          }`}
        >
          Nouveau Client
        </button>
        <button
          type="button"
          onClick={() => handleModeSwitch('signup_courier')}
          className={`py-2 rounded-lg transition ${
            mode === 'signup_courier' ? 'bg-orange-600 text-white shadow-xs' : 'text-slate-400 hover:text-white'
          }`}
        >
          Devenir Livreur
        </button>
      </div>

      {/* Single Secure Auth Form (Clients & Livreurs) */}
      <form onSubmit={handleSubmit} className="p-6 pb-4 space-y-4 text-xs">
        {errorMsg && (
          <div
            role="alert"
            className="p-3 bg-rose-500/10 border border-rose-500/30 rounded-xl text-rose-300 text-xs"
          >
            {errorMsg}
          </div>
        )}
        {successMsg && (
          <div
            role="status"
            className="p-3 bg-emerald-500/10 border border-emerald-500/30 rounded-xl text-emerald-300 text-xs"
          >
            {successMsg}
          </div>
        )}

        {/* Unified Client & Courier Login */}
        {mode === 'login' && (
          <div className="space-y-3.5">
            <div>
              <label htmlFor="bko-login-identifier" className="text-slate-300 font-semibold flex items-center gap-1.5 mb-1.5">
                <Smartphone className="w-3.5 h-3.5 text-orange-400" />
                Téléphone (+223) ou E-mail *
              </label>
              <input
                id="bko-login-identifier"
                type="text"
                autoComplete="username"
                required
                placeholder="Ex: +223 76 00 00 00 ou nom@exemple.ml"
                value={loginIdentifier}
                onChange={(e) => setLoginIdentifier(e.target.value)}
                className="w-full px-3 py-2.5 bg-slate-950 border border-slate-800 rounded-xl text-white text-xs outline-hidden focus:border-orange-500 font-mono"
              />
            </div>

            <div>
              <label htmlFor="bko-login-password" className="text-slate-300 font-semibold flex items-center gap-1.5 mb-1.5">
                <Lock className="w-3.5 h-3.5 text-orange-400" />
                Mot de passe *
              </label>
              <div className="relative">
                <input
                  id="bko-login-password"
                  type={showLoginPassword ? 'text' : 'password'}
                  autoComplete="current-password"
                  required
                  placeholder="••••••••"
                  value={loginPassword}
                  onChange={(e) => setLoginPassword(e.target.value)}
                  className="w-full px-3 py-2.5 pr-10 bg-slate-950 border border-slate-800 rounded-xl text-white text-xs outline-hidden focus:border-orange-500 font-mono"
                />
                <button
                  type="button"
                  onClick={() => setShowLoginPassword((prev) => !prev)}
                  aria-label="Afficher ou masquer le mot de passe"
                  className="absolute right-3 top-2.5 text-slate-400 hover:text-white"
                >
                  {showLoginPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            <label
              htmlFor="bko-remember-device"
              className="flex items-start gap-2.5 p-2.5 rounded-xl bg-slate-950/70 border border-slate-800/80 cursor-pointer hover:border-slate-700 transition"
            >
              <input
                id="bko-remember-device"
                type="checkbox"
                checked={rememberMe}
                onChange={(e) => setRememberMe(e.target.checked)}
                className="mt-0.5 h-3.5 w-3.5 rounded accent-orange-500 cursor-pointer"
              />
              <span className="leading-snug">
                <span className="block text-[11px] font-semibold text-slate-200">
                  Connexion automatique (Clients &amp; Livreurs)
                </span>
                <span className="block text-[10px] text-slate-400">
                  Restez connecté en toute sécurité sur cet appareil lors de vos prochaines visites.
                </span>
              </span>
            </label>
          </div>
        )}

        {/* Client Sign-Up mode */}
        {mode === 'signup_client' && (
          <div className="space-y-3">
            {renderPhoneInputBlock('bko-client-phone')}

            <div>
              <label htmlFor="bko-signup-fullname" className="text-slate-400 font-medium block mb-1">
                Nom Complet / Enseigne Marchand *
              </label>
              <input
                id="bko-signup-fullname"
                type="text"
                required
                placeholder="Ex: Boutique Kadi / Aminata Diallo"
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                className="w-full px-3 py-2 bg-slate-950 border border-slate-800 rounded-xl text-white text-xs outline-hidden focus:border-orange-500"
              />
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label htmlFor="bko-signup-commune" className="text-slate-400 font-medium block mb-1">
                  Commune
                </label>
                <select
                  id="bko-signup-commune"
                  value={commune}
                  onChange={(e) => setCommune(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-950 border border-slate-800 rounded-xl text-white text-xs outline-hidden"
                >
                  {BAMAKO_COMMUNES.map((c) => (
                    <option key={c} value={c}>{c}</option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="bko-signup-quartier" className="text-slate-400 font-medium block mb-1">
                  Quartier *
                </label>
                <input
                  id="bko-signup-quartier"
                  type="text"
                  required
                  placeholder="Ex: ACI 2000"
                  value={quartier}
                  onChange={(e) => setQuartier(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-950 border border-slate-800 rounded-xl text-white text-xs outline-hidden focus:border-orange-500"
                />
              </div>
            </div>

            <div>
              <label htmlFor="bko-signup-address" className="text-slate-400 font-medium block mb-1">
                Repère / Adresse habituelle
              </label>
              <input
                id="bko-signup-address"
                type="text"
                placeholder="Ex: Rue 312, Porte 18, près de l'agence Orange"
                value={addressDetails}
                onChange={(e) => setAddressDetails(e.target.value)}
                className="w-full px-3 py-2 bg-slate-950 border border-slate-800 rounded-xl text-white text-xs outline-hidden focus:border-orange-500"
              />
            </div>

            <div>
              <label htmlFor="bko-signup-email" className="text-slate-400 font-medium block mb-1">
                Adresse e-mail de contact (optionnel)
              </label>
              <input
                id="bko-signup-email"
                type="email"
                placeholder="optionnel@exemple.ml"
                value={optionalEmail}
                onChange={(e) => setOptionalEmail(e.target.value)}
                className="w-full px-3 py-2 bg-slate-950 border border-slate-800 rounded-xl text-white text-xs outline-hidden focus:border-orange-500 font-mono"
              />
            </div>

            {renderSignupPasswordBlock('bko-client')}
          </div>
        )}

        {/* Courier Sign-Up mode */}
        {mode === 'signup_courier' && (
          <div className="space-y-3">
            {renderPhoneInputBlock('bko-courier-phone')}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div>
                <label htmlFor="bko-courier-fullname" className="text-slate-400 font-medium block mb-1">
                  Nom &amp; Prénom du Livreur *
                </label>
                <input
                  id="bko-courier-fullname"
                  type="text"
                  required
                  placeholder="Ex: Bakary Koné"
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-950 border border-slate-800 rounded-xl text-white text-xs outline-hidden focus:border-orange-500"
                />
              </div>
              <div>
                <label htmlFor="bko-courier-email" className="text-slate-400 font-medium block mb-1">
                  E-mail de contact (optionnel)
                </label>
                <input
                  id="bko-courier-email"
                  type="email"
                  placeholder="optionnel@exemple.ml"
                  value={optionalEmail}
                  onChange={(e) => setOptionalEmail(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-950 border border-slate-800 rounded-xl text-white text-xs outline-hidden focus:border-orange-500 font-mono"
                />
              </div>
            </div>

            {renderSignupPasswordBlock('bko-courier')}

            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label htmlFor="bko-courier-commune" className="text-slate-400 font-medium block mb-1">
                  Commune de base
                </label>
                <select
                  id="bko-courier-commune"
                  value={commune}
                  onChange={(e) => setCommune(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-950 border border-slate-800 rounded-xl text-white text-xs outline-hidden"
                >
                  {BAMAKO_COMMUNES.map((c) => (
                    <option key={c} value={c}>{c}</option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="bko-courier-quartier" className="text-slate-400 font-medium block mb-1">
                  Quartier *
                </label>
                <input
                  id="bko-courier-quartier"
                  type="text"
                  required
                  placeholder="Ex: Badalabougou"
                  value={quartier}
                  onChange={(e) => setQuartier(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-950 border border-slate-800 rounded-xl text-white text-xs outline-hidden focus:border-orange-500"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label htmlFor="bko-courier-vehicle-type" className="text-slate-400 font-medium block mb-1">
                  Type de Véhicule *
                </label>
                <select
                  id="bko-courier-vehicle-type"
                  value={vehicleType}
                  onChange={(e) => setVehicleType(e.target.value as any)}
                  className="w-full px-3 py-2 bg-slate-950 border border-slate-800 rounded-xl text-white text-xs outline-hidden"
                >
                  <option value="moto">Moto (TVS / Djakarta)</option>
                  <option value="tricycle">Tricycle / Katakatani</option>
                  <option value="voiture">Voiture / Berline</option>
                  <option value="camionnette">Fourgonnette / Camionnette</option>
                </select>
              </div>
              <div>
                <label htmlFor="bko-courier-plate" className="text-slate-400 font-medium block mb-1">
                  Immatriculation *
                </label>
                <input
                  id="bko-courier-plate"
                  type="text"
                  required
                  placeholder="Ex: ML-1234-AX"
                  value={vehiclePlate}
                  onChange={(e) => setVehiclePlate(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-950 border border-slate-800 rounded-xl text-white text-xs outline-hidden focus:border-orange-500 font-mono uppercase"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label htmlFor="bko-courier-id-type" className="text-slate-400 font-medium block mb-1">
                  Type Pièce d&apos;Identité *
                </label>
                <select
                  id="bko-courier-id-type"
                  value={idDocumentType}
                  onChange={(e) => setIdDocumentType(e.target.value as any)}
                  className="w-full px-3 py-2 bg-slate-950 border border-slate-800 rounded-xl text-white text-xs outline-hidden"
                >
                  <option value="NINA">Carte NINA</option>
                  <option value="Carte Biométrique">Carte Nationale Biométrique</option>
                  <option value="Passeport">Passeport Malien</option>
                  <option value="Permis">Permis de Conduire</option>
                </select>
              </div>
              <div>
                <label htmlFor="bko-courier-id-number" className="text-slate-400 font-medium block mb-1">
                  N° Pièce d&apos;Identité *
                </label>
                <input
                  id="bko-courier-id-number"
                  type="text"
                  required
                  placeholder="Ex: NINA-19940212..."
                  value={idDocumentNumber}
                  onChange={(e) => setIdDocumentNumber(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-950 border border-slate-800 rounded-xl text-white text-xs outline-hidden focus:border-orange-500 font-mono uppercase"
                />
              </div>
            </div>

            <div>
              <label htmlFor="bko-courier-license" className="text-slate-400 font-medium block mb-1">
                Numéro Permis de Conduire *
              </label>
              <input
                id="bko-courier-license"
                type="text"
                required
                placeholder="Ex: PC-BKO-2024-8841"
                value={driverLicenseNumber}
                onChange={(e) => setDriverLicenseNumber(e.target.value)}
                className="w-full px-3 py-2 bg-slate-950 border border-slate-800 rounded-xl text-white text-xs outline-hidden focus:border-orange-500 font-mono uppercase"
              />
            </div>

            {/* Documents & Photo de profil (Storage sécurisé) */}
            <div className="p-3 bg-slate-950 border border-slate-800 rounded-xl space-y-2.5">
              <div className="text-[11px] font-semibold text-slate-300 flex items-center gap-1.5">
                <Camera className="w-3.5 h-3.5 text-orange-400" /> Pièces justificatives &amp; Photo de profil
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <label className="flex flex-col items-center justify-center p-2 bg-slate-900 border border-slate-800 hover:border-orange-500/50 rounded-lg cursor-pointer text-center transition">
                  {profilePhotoDataUrl ? (
                    <img
                      src={profilePhotoDataUrl}
                      alt="Photo profil"
                      className="w-8 h-8 rounded-full object-cover mb-1"
                    />
                  ) : (
                    <Camera className="w-4 h-4 text-orange-400 mb-1" />
                  )}
                  <span className="text-[10px] text-slate-300 font-medium truncate max-w-full">
                    {profilePhotoFile ? profilePhotoFile.name : 'Photo profil'}
                  </span>
                  <input
                    type="file"
                    accept="image/*"
                    onChange={handleProfilePhotoChange}
                    className="hidden"
                  />
                </label>

                <label className="flex flex-col items-center justify-center p-2 bg-slate-900 border border-slate-800 hover:border-orange-500/50 rounded-lg cursor-pointer text-center transition">
                  {idDocumentFile ? (
                    <FileCheck className="w-4 h-4 text-emerald-400 mb-1" />
                  ) : (
                    <Upload className="w-4 h-4 text-slate-400 mb-1" />
                  )}
                  <span className="text-[10px] text-slate-300 font-medium truncate max-w-full">
                    {idDocumentFile ? idDocumentFile.name : 'Scan Pièce ID'}
                  </span>
                  <input
                    type="file"
                    accept="image/*,.pdf"
                    onChange={(e) => setIdDocumentFile(e.target.files?.[0] || null)}
                    className="hidden"
                  />
                </label>

                <label className="flex flex-col items-center justify-center p-2 bg-slate-900 border border-slate-800 hover:border-orange-500/50 rounded-lg cursor-pointer text-center transition">
                  {driverLicenseFile ? (
                    <FileCheck className="w-4 h-4 text-emerald-400 mb-1" />
                  ) : (
                    <Upload className="w-4 h-4 text-slate-400 mb-1" />
                  )}
                  <span className="text-[10px] text-slate-300 font-medium truncate max-w-full">
                    {driverLicenseFile ? driverLicenseFile.name : 'Scan Permis'}
                  </span>
                  <input
                    type="file"
                    accept="image/*,.pdf"
                    onChange={(e) => setDriverLicenseFile(e.target.files?.[0] || null)}
                    className="hidden"
                  />
                </label>
              </div>
            </div>

            <p className="text-[10px] text-slate-400 italic">
              * Validation administrative requise : votre statut initial sera « En attente » jusqu&apos;au contrôle de vos documents par la direction BKO-Livraison.
            </p>
          </div>
        )}

        <div className="pt-1">
          <button
            type="submit"
            disabled={loading}
            className="w-full py-2.5 bg-orange-600 hover:bg-orange-500 disabled:opacity-50 text-white font-bold rounded-xl text-xs shadow-md transition inline-flex items-center justify-center gap-2"
          >
            {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <UserCheck className="w-4 h-4" />}
            {loading
              ? 'Vérification sécurisée en cours...'
              : mode === 'login'
              ? 'Se connecter'
              : mode === 'signup_client'
              ? 'Créer mon compte client'
              : 'Soumettre ma candidature de livreur'}
          </button>
        </div>
      </form>

      {/* Discreet Admin Access (strictly reserved for Administrateur) */}
      {mode === 'login' && (
        <div className="px-6 pb-5 pt-2 border-t border-slate-800/70">
          <button
            type="button"
            onClick={() => {
              setAdminTransitionOpen((prev) => !prev);
              setAdminErrorMsg(null);
            }}
            aria-expanded={adminTransitionOpen}
            className="w-full flex items-center justify-between text-[11px] font-medium text-slate-400 hover:text-slate-200 transition py-1"
          >
            <span className="flex items-center gap-1.5">
              <Lock className="w-3 h-3 text-slate-500" />
              Accès Administrateur
            </span>
            <ChevronDown
              className={`w-3.5 h-3.5 transition-transform ${adminTransitionOpen ? 'rotate-180' : ''}`}
            />
          </button>

          {adminTransitionOpen && (
            <form onSubmit={handleAdminTransitionSubmit} className="mt-3 p-3.5 rounded-xl bg-slate-950/80 border border-slate-800 space-y-3 text-xs">
              {adminErrorMsg && (
                <div
                  role="alert"
                  className="p-2.5 bg-rose-500/10 border border-rose-500/30 rounded-lg text-rose-300 text-[11px]"
                >
                  {adminErrorMsg}
                </div>
              )}

              <div>
                <label htmlFor="bko-admin-email" className="text-slate-400 font-medium block mb-1">
                  E-mail Administrateur *
                </label>
                <input
                  id="bko-admin-email"
                  type="email"
                  autoComplete="email"
                  required
                  placeholder="admin@bko-livraison.ml"
                  value={adminEmail}
                  onChange={(e) => setAdminEmail(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-900 border border-slate-800 rounded-xl text-white text-xs outline-hidden focus:border-orange-500 font-mono"
                />
              </div>

              <div>
                <label htmlFor="bko-admin-password" className="text-slate-400 font-medium block mb-1">
                  Mot de passe *
                </label>
                <div className="relative">
                  <input
                    id="bko-admin-password"
                    type={showAdminPassword ? 'text' : 'password'}
                    autoComplete="current-password"
                    required
                    placeholder="••••••••"
                    value={adminPassword}
                    onChange={(e) => setAdminPassword(e.target.value)}
                    className="w-full px-3 py-2 pr-10 bg-slate-900 border border-slate-800 rounded-xl text-white text-xs outline-hidden focus:border-orange-500 font-mono"
                  />
                  <button
                    type="button"
                    onClick={() => setShowAdminPassword(!showAdminPassword)}
                    aria-label="Afficher ou masquer le mot de passe administrateur"
                    className="absolute right-2.5 top-2 text-slate-400 hover:text-white"
                  >
                    {showAdminPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <button
                type="submit"
                disabled={adminLoading}
                className="w-full py-2 rounded-xl bg-slate-800 hover:bg-slate-700 disabled:opacity-50 text-white font-semibold text-xs border border-slate-700 transition"
              >
                {adminLoading ? 'Vérification...' : 'Connexion Administrateur'}
              </button>
            </form>
          )}
        </div>
      )}
    </div>
  );
};

interface AuthModalProps {
  isOpen: boolean;
  onClose: () => void;
  defaultMode?: 'login' | 'signup_client' | 'signup_courier';
}

export const AuthModal: React.FC<AuthModalProps> = ({
  isOpen,
  onClose,
  defaultMode = 'login',
}) => {
  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-xs overflow-y-auto">
      <div className="relative w-full max-w-lg bg-slate-900 border border-slate-800 rounded-2xl shadow-2xl overflow-hidden text-slate-100 my-auto">
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-800 bg-slate-950/60">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-5 h-5 text-orange-500" />
            <h3 className="text-sm font-bold text-white">
              Authentification Sécurisée BKO-Livraison
            </h3>
          </div>
          <button
            onClick={onClose}
            aria-label="Fermer"
            className="p-1.5 text-slate-400 hover:text-white rounded-lg hover:bg-slate-800 transition"
          >
            <X className="w-5 h-5" />
          </button>
        </div>
        <AuthFormContent defaultMode={defaultMode} onSuccess={onClose} />
      </div>
    </div>
  );
};
