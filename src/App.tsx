import React, { useState, useRef } from 'react';
import { GoogleGenAI, Type } from '@google/genai';
import html2canvas from 'html2canvas';
import jsPDF from 'jspdf';
import { Loader2, Download, FileText, RefreshCw, Check, Edit2 } from 'lucide-react';

const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });

type Step = 'input' | 'select' | 'select_details' | 'generating_details' | 'chart';

export default function App() {
  const [step, setStep] = useState<Step>('input');
  const [mainGoal, setMainGoal] = useState('');
  const [suggestions, setSuggestions] = useState<string[]>([]);
  const [selectedSubGoals, setSelectedSubGoals] = useState<string[]>([]);
  
  // New state for detail selection
  const [currentSubGoalIndex, setCurrentSubGoalIndex] = useState(0);
  const [detailSuggestions, setDetailSuggestions] = useState<string[]>([]);
  const [selectedDetails, setSelectedDetails] = useState<Record<string, string[]>>({});

  const [chartData, setChartData] = useState<string[][]>(Array(9).fill(Array(9).fill('')));
  const [loading, setLoading] = useState(false);
  const chartRef = useRef<HTMLDivElement>(null);
  const [editingCell, setEditingCell] = useState<{ gridIndex: number; cellIndex: number } | null>(null);
  const [editValue, setEditValue] = useState('');
  const [isSaving, setIsSaving] = useState(false);

  const cleanJsonString = (str: string) => {
    let cleaned = str.trim();
    if (cleaned.startsWith('```json')) cleaned = cleaned.substring(7);
    else if (cleaned.startsWith('```')) cleaned = cleaned.substring(3);
    if (cleaned.endsWith('```')) cleaned = cleaned.substring(0, cleaned.length - 3);
    return cleaned.trim();
  };

  const generateSuggestions = async (goal: string, isRetry = false) => {
    setLoading(true);
    try {
      const response = await fetch('/api/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt: `사용자가 '${goal}'라는 목표를 달성하기 위한 만다라트 계획표를 작성하려고 합니다. 이 목표를 달성하기 위한 핵심 하위 목표(Sub-goal) 14가지를 단답형(명사형)으로 추천해주세요.`,
          schema: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
          }
        })
      });
      
      if (!response.ok) {
        const errorData = await response.json();
        throw new Error(errorData.error || 'API request failed');
      }
      
      const data = await response.json();
      const text = data.text || '[]';
      const newSuggestions = JSON.parse(cleanJsonString(text));
      if (isRetry) {
        const filtered = newSuggestions.filter((s: string) => !selectedSubGoals.includes(s));
        setSuggestions(prev => Array.from(new Set([...prev, ...filtered])));
      } else {
        setSuggestions(newSuggestions);
        setSelectedSubGoals([]);
        setStep('select');
      }
    } catch (error: any) {
      console.error('Error generating suggestions:', error);
      alert(`추천을 가져오는 중 오류가 발생했습니다.\n상세 오류: ${error.message || error}`);
    } finally {
      setLoading(false);
    }
  };

  const generateDetails = async () => {
    setStep('generating_details');
    try {
      const schema = {
        type: Type.OBJECT,
        properties: selectedSubGoals.reduce((acc, goal) => {
          acc[goal] = {
            type: Type.ARRAY,
            items: { type: Type.STRING },
            description: `${goal}를 달성하기 위한 8가지 실천 방안`,
          };
          return acc;
        }, {} as Record<string, any>),
        required: selectedSubGoals,
      };

      const response = await fetch('/api/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt: `사용자가 '${mainGoal}'라는 최종 목표를 달성하기 위해 8가지 하위 목표를 선택했습니다: ${selectedSubGoals.join(', ')}.\n각 하위 목표를 달성하기 위한 구체적인 실천 방안 8가지를 작성해주세요.\nJSON 형식으로 반환해주세요. 키는 하위 목표 이름이고, 값은 8개의 실천 방안(단답형 또는 짧은 문장)이 담긴 배열이어야 합니다.`,
          schema
        })
      });

      if (!response.ok) {
        const errorData = await response.json();
        throw new Error(errorData.error || 'API request failed');
      }
      
      const data = await response.json();
      const text = data.text || '{}';
      const details = JSON.parse(cleanJsonString(text));
      
      const newChartData: string[][] = Array(9).fill([]).map(() => Array(9).fill(''));
      
      newChartData[4] = [
        selectedSubGoals[0], selectedSubGoals[1], selectedSubGoals[2],
        selectedSubGoals[3], mainGoal,            selectedSubGoals[4],
        selectedSubGoals[5], selectedSubGoals[6], selectedSubGoals[7]
      ];

      const outerGridIndices = [0, 1, 2, 3, 5, 6, 7, 8];
      
      outerGridIndices.forEach((gridIndex, i) => {
        const subGoal = selectedSubGoals[i];
        const actions = details[subGoal] || Array(8).fill('');
        while (actions.length < 8) actions.push('');
        
        newChartData[gridIndex] = [
          actions[0], actions[1], actions[2],
          actions[3], subGoal,    actions[4],
          actions[5], actions[6], actions[7]
        ];
      });

      setChartData(newChartData);
      setStep('chart');
    } catch (error: any) {
      console.error('Error generating details:', error);
      alert(`세부 계획을 생성하는 중 오류가 발생했습니다.\n상세 오류: ${error.message || error}`);
      setStep('select');
    }
  };

  const startDetailSelection = () => {
    setStep('select_details');
    setCurrentSubGoalIndex(0);
    setSelectedDetails({});
    fetchDetailSuggestions(selectedSubGoals[0]);
  };

  const fetchDetailSuggestions = async (subGoal: string, isRetry = false) => {
    setLoading(true);
    try {
      const response = await fetch('/api/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt: `사용자가 '${mainGoal}'라는 최종 목표를 달성하기 위해 '${subGoal}'라는 하위 목표를 세웠습니다. 이 '${subGoal}'를 달성하기 위한 구체적인 실천 방안 14가지를 단답형(명사형 또는 짧은 문장)으로 추천해주세요.`,
          schema: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
          }
        })
      });

      if (!response.ok) {
        const errorData = await response.json();
        throw new Error(errorData.error || 'API request failed');
      }
      
      const data = await response.json();
      const text = data.text || '[]';
      const newSuggestions = JSON.parse(cleanJsonString(text));
      if (isRetry) {
        const currentSelected = selectedDetails[subGoal] || [];
        const filtered = newSuggestions.filter((s: string) => !currentSelected.includes(s));
        setDetailSuggestions(prev => Array.from(new Set([...prev, ...filtered])));
      } else {
        setDetailSuggestions(newSuggestions);
      }
    } catch (error: any) {
      console.error('Error generating detail suggestions:', error);
      alert(`추천을 가져오는 중 오류가 발생했습니다.\n상세 오류: ${error.message || error}`);
    } finally {
      setLoading(false);
    }
  };

  const toggleSelection = (goal: string) => {
    if (selectedSubGoals.includes(goal)) {
      setSelectedSubGoals(prev => prev.filter(g => g !== goal));
    } else {
      if (selectedSubGoals.length < 8) {
        setSelectedSubGoals(prev => [...prev, goal]);
      }
    }
  };

  const toggleDetailSelection = (detail: string) => {
    const subGoal = selectedSubGoals[currentSubGoalIndex];
    const currentSelected = selectedDetails[subGoal] || [];
    
    if (currentSelected.includes(detail)) {
      setSelectedDetails(prev => ({
        ...prev,
        [subGoal]: currentSelected.filter(d => d !== detail)
      }));
    } else {
      if (currentSelected.length < 8) {
        setSelectedDetails(prev => ({
          ...prev,
          [subGoal]: [...currentSelected, detail]
        }));
      }
    }
  };

  const handleNextDetailStep = () => {
    if (currentSubGoalIndex < 7) {
      const nextIndex = currentSubGoalIndex + 1;
      setCurrentSubGoalIndex(nextIndex);
      fetchDetailSuggestions(selectedSubGoals[nextIndex]);
    } else {
      // Build chart data
      const newChartData: string[][] = Array(9).fill([]).map(() => Array(9).fill(''));
      
      newChartData[4] = [
        selectedSubGoals[0], selectedSubGoals[1], selectedSubGoals[2],
        selectedSubGoals[3], mainGoal,            selectedSubGoals[4],
        selectedSubGoals[5], selectedSubGoals[6], selectedSubGoals[7]
      ];

      const outerGridIndices = [0, 1, 2, 3, 5, 6, 7, 8];
      
      outerGridIndices.forEach((gridIndex, i) => {
        const subGoal = selectedSubGoals[i];
        const actions = selectedDetails[subGoal] || Array(8).fill('');
        while (actions.length < 8) actions.push('');
        
        newChartData[gridIndex] = [
          actions[0], actions[1], actions[2],
          actions[3], subGoal,    actions[4],
          actions[5], actions[6], actions[7]
        ];
      });

      setChartData(newChartData);
      setStep('chart');
    }
  };

  const saveAsPNG = async () => {
    if (!chartRef.current) return;
    setIsSaving(true);
    try {
      const canvas = await html2canvas(chartRef.current, { scale: 2, useCORS: true, backgroundColor: '#ffffff' });
      const link = document.createElement('a');
      link.download = 'mandalart.png';
      link.href = canvas.toDataURL('image/png');
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
    } catch (error) {
      console.error('Error saving PNG:', error);
    } finally {
      setIsSaving(false);
    }
  };

  const saveAsPDF = async () => {
    if (!chartRef.current) return;
    setIsSaving(true);
    try {
      const canvas = await html2canvas(chartRef.current, { scale: 2, useCORS: true, backgroundColor: '#ffffff' });
      const imgData = canvas.toDataURL('image/png');
      const pdf = new jsPDF({
        orientation: 'landscape',
        unit: 'mm',
        format: 'a4',
      });
      
      const pdfWidth = pdf.internal.pageSize.getWidth();
      const pdfHeight = (canvas.height * pdfWidth) / canvas.width;
      
      pdf.addImage(imgData, 'PNG', 0, 0, pdfWidth, pdfHeight);
      pdf.save('mandalart.pdf');
    } catch (error) {
      console.error('Error saving PDF:', error);
    } finally {
      setIsSaving(false);
    }
  };

  const handleCellClick = (gridIndex: number, cellIndex: number) => {
    setEditingCell({ gridIndex, cellIndex });
    setEditValue(chartData[gridIndex][cellIndex]);
  };

  const saveCellEdit = () => {
    if (editingCell) {
      const newData = [...chartData];
      newData[editingCell.gridIndex] = [...newData[editingCell.gridIndex]];
      newData[editingCell.gridIndex][editingCell.cellIndex] = editValue;
      
      if (editingCell.gridIndex === 4 && editingCell.cellIndex === 4) {
        setMainGoal(editValue);
      } else if (editingCell.gridIndex === 4 && editingCell.cellIndex !== 4) {
        const outerGridIndices = [0, 1, 2, 3, 5, 6, 7, 8];
        const subGoalIndex = editingCell.cellIndex > 4 ? editingCell.cellIndex - 1 : editingCell.cellIndex;
        const targetGridIndex = outerGridIndices[subGoalIndex];
        newData[targetGridIndex] = [...newData[targetGridIndex]];
        newData[targetGridIndex][4] = editValue;
      } else if (editingCell.gridIndex !== 4 && editingCell.cellIndex === 4) {
        const outerGridIndices = [0, 1, 2, 3, 5, 6, 7, 8];
        const subGoalIndex = outerGridIndices.indexOf(editingCell.gridIndex);
        const centerCellIndex = subGoalIndex >= 4 ? subGoalIndex + 1 : subGoalIndex;
        newData[4] = [...newData[4]];
        newData[4][centerCellIndex] = editValue;
      }

      setChartData(newData);
      setEditingCell(null);
    }
  };

  return (
    <div className="min-h-screen bg-gray-50 text-gray-900 font-sans p-4 md:p-8">
      <div className="max-w-6xl mx-auto">
        {step === 'input' && (
          <div className="flex flex-col items-center justify-center min-h-[80vh] space-y-8 animate-in fade-in zoom-in duration-500">
            <div className="text-center space-y-4">
              <h1 className="text-4xl md:text-5xl font-bold tracking-tight text-indigo-600">만다라트 계획표 만들기</h1>
              <p className="text-lg text-gray-600">핵심 목표를 입력하면 AI가 하위 목표와 실천 방안을 추천해드립니다.</p>
            </div>
            
            <div className="w-full max-w-xl space-y-4 bg-white p-8 rounded-2xl shadow-xl border border-gray-100">
              <div className="space-y-2">
                <label htmlFor="goal" className="block text-sm font-medium text-gray-700">최종 목표</label>
                <input
                  id="goal"
                  type="text"
                  value={mainGoal}
                  onChange={(e) => setMainGoal(e.target.value)}
                  placeholder="예: 2024년 바디프로필 찍기, 유튜브 구독자 1만명 달성"
                  className="w-full px-4 py-3 rounded-xl border border-gray-300 focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 transition-all text-lg"
                  onKeyDown={(e) => e.key === 'Enter' && mainGoal && generateSuggestions(mainGoal)}
                />
              </div>
              <button
                onClick={() => generateSuggestions(mainGoal)}
                disabled={!mainGoal || loading}
                className="w-full py-4 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl font-semibold text-lg transition-all disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center shadow-md hover:shadow-lg"
              >
                {loading ? <Loader2 className="w-6 h-6 animate-spin" /> : '하위 목표 추천받기'}
              </button>
            </div>
          </div>
        )}

        {step === 'select' && (
          <div className="space-y-8 animate-in fade-in slide-in-from-bottom-4 duration-500">
            <div className="text-center space-y-2">
              <h2 className="text-3xl font-bold text-gray-900">하위 목표 선택</h2>
              <p className="text-gray-600 text-lg">
                <span className="font-semibold text-indigo-600">'{mainGoal}'</span> 달성을 위한 8가지 핵심 목표를 선택해주세요.
              </p>
              <div className="inline-block px-4 py-2 bg-indigo-100 text-indigo-800 rounded-full font-medium mt-2">
                선택됨: {selectedSubGoals.length} / 8
              </div>
            </div>

            <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4">
              {suggestions.map((goal, idx) => {
                const isSelected = selectedSubGoals.includes(goal);
                return (
                  <button
                    key={idx}
                    onClick={() => toggleSelection(goal)}
                    className={`p-4 rounded-xl border-2 text-left transition-all duration-200 flex items-start justify-between group ${
                      isSelected 
                        ? 'border-indigo-500 bg-indigo-50 shadow-md' 
                        : 'border-gray-200 bg-white hover:border-indigo-300 hover:shadow-sm'
                    }`}
                  >
                    <span className={`font-medium ${isSelected ? 'text-indigo-900' : 'text-gray-700 group-hover:text-gray-900'}`}>
                      {goal}
                    </span>
                    {isSelected && <Check className="w-5 h-5 text-indigo-600 flex-shrink-0 ml-2" />}
                  </button>
                );
              })}
            </div>

            <div className="flex flex-col sm:flex-row items-center justify-center gap-4 pt-8 border-t border-gray-200">
              <button
                onClick={() => generateSuggestions(mainGoal, true)}
                disabled={loading}
                className="px-6 py-3 bg-white border border-gray-300 text-gray-700 rounded-xl font-medium hover:bg-gray-50 transition-all flex items-center shadow-sm"
              >
                {loading ? <Loader2 className="w-5 h-5 animate-spin mr-2" /> : <RefreshCw className="w-5 h-5 mr-2" />}
                마음에 드는게 없나요? 더 추천받기
              </button>
              <button
                onClick={generateDetails}
                disabled={selectedSubGoals.length !== 8}
                className="px-6 py-3 bg-indigo-100 text-indigo-700 rounded-xl font-semibold hover:bg-indigo-200 transition-all disabled:opacity-50 disabled:cursor-not-allowed shadow-sm"
              >
                AI 자동 완성하기
              </button>
              <button
                onClick={startDetailSelection}
                disabled={selectedSubGoals.length !== 8}
                className="px-6 py-3 bg-indigo-600 text-white rounded-xl font-semibold hover:bg-indigo-700 transition-all disabled:opacity-50 disabled:cursor-not-allowed shadow-md hover:shadow-lg"
              >
                직접 선택하며 완성하기
              </button>
            </div>
            
            {selectedSubGoals.length < 8 && (
              <p className="text-center text-amber-600 font-medium">
                8개를 모두 선택해야 다음으로 넘어갈 수 있습니다. (현재 {8 - selectedSubGoals.length}개 부족)
              </p>
            )}
          </div>
        )}

        {step === 'generating_details' && (
          <div className="flex flex-col items-center justify-center min-h-[60vh] space-y-6">
            <Loader2 className="w-16 h-16 text-indigo-600 animate-spin" />
            <h2 className="text-2xl font-bold text-gray-800">계획표를 완성하고 있습니다...</h2>
            <p className="text-gray-500">선택하신 8개의 목표에 대한 구체적인 실천 방안을 AI가 생성 중입니다.</p>
          </div>
        )}

        {step === 'select_details' && (
          <div className="space-y-8 animate-in fade-in slide-in-from-bottom-4 duration-500">
            <div className="text-center space-y-2">
              <h2 className="text-3xl font-bold text-gray-900">세부 실천 방안 선택 ({currentSubGoalIndex + 1}/8)</h2>
              <p className="text-gray-600 text-lg">
                <span className="font-semibold text-indigo-600">'{selectedSubGoals[currentSubGoalIndex]}'</span> 달성을 위한 8가지 실천 방안을 선택해주세요.
              </p>
              <div className="inline-block px-4 py-2 bg-indigo-100 text-indigo-800 rounded-full font-medium mt-2">
                선택됨: {(selectedDetails[selectedSubGoals[currentSubGoalIndex]] || []).length} / 8
              </div>
            </div>

            <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4">
              {detailSuggestions.map((detail, idx) => {
                const currentSelected = selectedDetails[selectedSubGoals[currentSubGoalIndex]] || [];
                const isSelected = currentSelected.includes(detail);
                return (
                  <button
                    key={idx}
                    onClick={() => toggleDetailSelection(detail)}
                    className={`p-4 rounded-xl border-2 text-left transition-all duration-200 flex items-start justify-between group ${
                      isSelected 
                        ? 'border-indigo-500 bg-indigo-50 shadow-md' 
                        : 'border-gray-200 bg-white hover:border-indigo-300 hover:shadow-sm'
                    }`}
                  >
                    <span className={`font-medium ${isSelected ? 'text-indigo-900' : 'text-gray-700 group-hover:text-gray-900'}`}>
                      {detail}
                    </span>
                    {isSelected && <Check className="w-5 h-5 text-indigo-600 flex-shrink-0 ml-2" />}
                  </button>
                );
              })}
            </div>

            <div className="flex flex-col sm:flex-row items-center justify-center gap-4 pt-8 border-t border-gray-200">
              <button
                onClick={() => fetchDetailSuggestions(selectedSubGoals[currentSubGoalIndex], true)}
                disabled={loading}
                className="px-6 py-3 bg-white border border-gray-300 text-gray-700 rounded-xl font-medium hover:bg-gray-50 transition-all flex items-center shadow-sm"
              >
                {loading ? <Loader2 className="w-5 h-5 animate-spin mr-2" /> : <RefreshCw className="w-5 h-5 mr-2" />}
                마음에 드는게 없나요? 더 추천받기
              </button>
              <button
                onClick={handleNextDetailStep}
                disabled={(selectedDetails[selectedSubGoals[currentSubGoalIndex]] || []).length !== 8}
                className="px-8 py-3 bg-indigo-600 text-white rounded-xl font-semibold hover:bg-indigo-700 transition-all disabled:opacity-50 disabled:cursor-not-allowed shadow-md hover:shadow-lg"
              >
                {currentSubGoalIndex < 7 ? '다음 목표 설정하기' : '계획표 완성하기'}
              </button>
            </div>
            
            {(selectedDetails[selectedSubGoals[currentSubGoalIndex]] || []).length < 8 && (
              <p className="text-center text-amber-600 font-medium">
                8개를 모두 선택해야 다음으로 넘어갈 수 있습니다. (현재 {8 - (selectedDetails[selectedSubGoals[currentSubGoalIndex]] || []).length}개 부족)
              </p>
            )}
          </div>
        )}

        {step === 'chart' && (
          <div className="space-y-8 animate-in fade-in duration-700">
            <div className="flex flex-col md:flex-row items-center justify-between gap-4 bg-white p-4 rounded-2xl shadow-sm border border-gray-100">
              <div>
                <h2 className="text-2xl font-bold text-gray-900">나만의 만다라트 계획표</h2>
                <p className="text-gray-500 text-sm mt-1">칸을 클릭하여 내용을 직접 수정할 수 있습니다.</p>
              </div>
              <div className="flex flex-col items-end gap-2">
                <div className="flex items-center gap-3">
                  <button
                    onClick={saveAsPNG}
                    disabled={isSaving}
                    className="px-4 py-2 bg-white border border-gray-300 text-gray-700 rounded-lg font-medium hover:bg-gray-50 transition-all flex items-center shadow-sm disabled:opacity-50"
                  >
                    {isSaving ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <Download className="w-4 h-4 mr-2" />}
                    PNG 저장
                  </button>
                  <button
                    onClick={saveAsPDF}
                    disabled={isSaving}
                    className="px-4 py-2 bg-indigo-600 text-white rounded-lg font-medium hover:bg-indigo-700 transition-all flex items-center shadow-sm disabled:opacity-50"
                  >
                    {isSaving ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <FileText className="w-4 h-4 mr-2" />}
                    PDF 저장
                  </button>
                </div>
                <p className="text-xs text-gray-400">* 다운로드가 안 되면 앱을 '새 탭에서 열기'로 실행해주세요.</p>
              </div>
            </div>

            <div className="overflow-x-auto pb-8">
              <div 
                ref={chartRef} 
                className="min-w-[800px] max-w-[1000px] mx-auto bg-white p-8 rounded-xl shadow-sm border border-gray-200"
              >
                <div className="text-center mb-6">
                  <h1 className="text-3xl font-black text-gray-900 mb-2">{mainGoal}</h1>
                  <p className="text-gray-500 font-medium">만든이: 초실행관</p>
                </div>
                
                <div className="grid grid-cols-3 gap-2 bg-gray-300 p-2 rounded-lg">
                  {chartData.map((grid, gridIndex) => (
                    <div key={gridIndex} className="grid grid-cols-3 gap-[1px] bg-gray-300">
                      {grid.map((cellText, cellIndex) => {
                        const isCenterGrid = gridIndex === 4;
                        const isCenterCell = cellIndex === 4;
                        const isMainGoal = isCenterGrid && isCenterCell;
                        const isSubGoal = (isCenterGrid && !isCenterCell) || (!isCenterGrid && isCenterCell);
                        
                        let bgColor = 'bg-white';
                        let textColor = 'text-gray-800';
                        let fontWeight = 'font-normal';
                        
                        if (isMainGoal) {
                          bgColor = 'bg-indigo-600';
                          textColor = 'text-white';
                          fontWeight = 'font-black text-lg';
                        } else if (isSubGoal) {
                          bgColor = 'bg-indigo-100';
                          textColor = 'text-indigo-900';
                          fontWeight = 'font-bold';
                        }

                        return (
                          <div
                            key={cellIndex}
                            onClick={() => handleCellClick(gridIndex, cellIndex)}
                            className={`${bgColor} ${textColor} ${fontWeight} aspect-square flex items-center justify-center p-2 text-center text-sm md:text-base cursor-pointer hover:opacity-90 transition-opacity relative group overflow-hidden break-words`}
                          >
                            <span className="line-clamp-4">{cellText}</span>
                            <div className="absolute inset-0 bg-black/5 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity">
                              <Edit2 className="w-4 h-4 text-gray-600" />
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        )}

        {editingCell && (
          <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4 animate-in fade-in duration-200">
            <div className="bg-white rounded-2xl shadow-2xl p-6 w-full max-w-md animate-in zoom-in-95 duration-200">
              <h3 className="text-lg font-bold text-gray-900 mb-4">내용 수정</h3>
              <textarea
                value={editValue}
                onChange={(e) => setEditValue(e.target.value)}
                className="w-full px-4 py-3 rounded-xl border border-gray-300 focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 transition-all min-h-[100px] resize-none"
                autoFocus
              />
              <div className="flex justify-end gap-3 mt-6">
                <button
                  onClick={() => setEditingCell(null)}
                  className="px-4 py-2 text-gray-600 hover:bg-gray-100 rounded-lg font-medium transition-all"
                >
                  취소
                </button>
                <button
                  onClick={saveCellEdit}
                  className="px-4 py-2 bg-indigo-600 text-white rounded-lg font-medium hover:bg-indigo-700 transition-all shadow-sm"
                >
                  저장
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
